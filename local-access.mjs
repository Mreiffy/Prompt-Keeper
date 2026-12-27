import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { atomicWrite } from "./storage.mjs";

const minute = 60000;
const hex = bytes => randomBytes(bytes).toString("hex");
const keyPath = (directory, port) => path.join(directory, ".local-access-" + port + ".key");
const sign = (key, value) => createHmac("sha256", key).update(value).digest("hex");
export const controlToken = key => sign(key, "Prompt Keeper local control v1");
export const stopPhoneToken = key => sign(key, "Prompt Keeper stop phone v1");
export const listenerProof = (key, nonce) => sign(key, "Prompt Keeper listener v1 " + nonce);
export function readControlKey(directory, port) {
  const key = readFileSync(keyPath(directory, port));
  if (key.length !== 32) throw new Error("Invalid local app identity.");
  return key;
}
export function matches(a, b) {
  return typeof a === "string" && typeof b === "string" && /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

// The desktop and the phone use independent credentials and challenge stores.
export function browserKey(publicKey) {
  if (typeof publicKey !== "string" || publicKey.length !== 124) return null;
  const der = Buffer.from(publicKey, "base64");
  try {
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") return der;
  } catch {}
  return null;
}

export function signedChallenge(der, nonce, signature) {
  if (typeof signature !== "string" || signature.length !== 88) return false;
  const key = createPublicKey({ key: Buffer.from(der), format: "der", type: "spki" });
  return verify("sha256", Buffer.from("Prompt Keeper browser v1 " + nonce),
    { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64"));
}

export function createLocalAccess(directory, port) {
  // Only the process which successfully bound the port replaces its owner-only control key.
  const key = randomBytes(32);
  atomicWrite(keyPath(directory, port), key);
  const owner = controlToken(key);
  const codes = new Map(), challenges = new Map(), sessions = new Map();
  let db;
  function browsers() {
    if (db) return db;
    const file = path.join(directory, "local-browsers.sqlite");
    closeSync(openSync(file, "a", 0o600));
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS browsers (id TEXT PRIMARY KEY, public_key BLOB NOT NULL, expires INTEGER NOT NULL)");
    return db;
  }
  function issueCode() {
    const now = Date.now();
    for (const [code, expires] of codes) if (expires <= now) codes.delete(code);
    if (codes.size >= 32) codes.delete(codes.keys().next().value);
    const code = "PKL-" + hex(16);
    codes.set(code, now + 5 * minute);
    return code;
  }
  function openSession(id, expires) {
    const access = sign(key, "Prompt Keeper browser session v1 " + id);
    sessions.set(access, expires);
    return { access };
  }
  function enroll(code, publicKey) {
    if (typeof code !== "string" || !(codes.get(code) > Date.now())) return null;
    const der = browserKey(publicKey);
    if (!der) return null;
    codes.delete(code);
    const id = hex(16), expires = Date.now() + 90 * 24 * 60 * minute;
    const db = browsers();
    db.prepare("DELETE FROM browsers WHERE expires<=?").run(Date.now());
    db.prepare("INSERT INTO browsers VALUES(?,?,?)").run(id, der, expires);
    return { id, ...openSession(id, expires) };
  }
  function challenge(id) {
    if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) return null;
    const now = Date.now();
    const browser = browsers().prepare("SELECT expires FROM browsers WHERE id=? AND expires>?").get(id, now);
    if (!browser) return null;
    for (const [nonce, record] of challenges) if (record.until <= now) challenges.delete(nonce);
    if (challenges.size >= 256) challenges.delete(challenges.keys().next().value);
    const nonce = hex(32);
    challenges.set(nonce, { id, until: now + minute });
    return { nonce };
  }
  function resume({ id, nonce, signature }) {
    if (typeof signature !== "string" || signature.length !== 88) return null;
    const record = challenges.get(nonce);
    if (!record || record.id !== id || record.until <= Date.now()) return null;
    const browser = browsers().prepare("SELECT public_key,expires FROM browsers WHERE id=? AND expires>?").get(id, Date.now());
    if (!browser) return null;
    if (!signedChallenge(browser.public_key, nonce, signature)) return null;
    challenges.delete(nonce);
    return openSession(id, browser.expires);
  }
  return {
    issueCode, enroll, challenge, resume,
    proof(nonce) { return listenerProof(key, nonce); },
    authorized(token) { return matches(token, owner) || (sessions.get(token) || 0) > Date.now(); },
    canStopPhone(token) { return matches(token, stopPhoneToken(key)); },
    forget() { browsers().exec("DELETE FROM browsers"); codes.clear(); challenges.clear(); sessions.clear(); }
  };
}
