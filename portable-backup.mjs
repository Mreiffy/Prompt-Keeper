import { createCipheriv, createDecipheriv, generateKeyPair, privateDecrypt, publicEncrypt, randomBytes, randomUUID, scrypt } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";
import { atomicWrite } from "./storage.mjs";
import { readVault } from "./vault-store.mjs";

const format = "prompt-keeper-encrypted-v1";
const bad = message => Object.assign(new Error(message), { status: 422 });
const b64 = value => value.toString("base64");
const bytes = value => Buffer.from(value, "base64");
const limit = 512_000_000;
function seal(key, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(format));
  const content = Buffer.concat([cipher.update(data), cipher.final()]);
  return { iv: b64(iv), text: b64(content), tag: b64(cipher.getAuthTag()) };
}
function open(key, box) {
  const cipher = createDecipheriv("aes-256-gcm", key, bytes(box.iv), { authTagLength: 16 });
  cipher.setAAD(Buffer.from(format));
  cipher.setAuthTag(bytes(box.tag));
  return Buffer.concat([cipher.update(bytes(box.text)), cipher.final()]);
}
async function derive(password, salt) {
  if (typeof password !== "string" || !password.trim() || password.length > 512 || salt.length !== 16)
    throw bad("Enter a backup password.");
  return promisify(scrypt)(password, salt, 32, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 });
}

// The scheduler can encrypt with the public key. Decryption still requires the password.
async function setupKeys(password) {
  const salt = randomBytes(16), key = await derive(password, salt);
  const pair = await promisify(generateKeyPair)("rsa", { modulusLength: 3072 });
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "der" });
  try {
    return { publicKey: pair.publicKey.export({ type: "spki", format: "pem" }),
      recovery: { salt: b64(salt), box: seal(key, privateKey) } };
  } finally { key.fill(0); privateKey.fill(0); }
}

async function decrypt(archive, password) {
  if (archive?.format !== format) throw bad("Choose an encrypted Prompt Keeper library backup.");
  try {
    const key = await derive(password, bytes(archive.recovery.salt));
    const privateKey = open(key, archive.recovery.box);
    const fileKey = privateDecrypt({ key: privateKey, type: "pkcs8", format: "der", oaepHash: "sha256" }, bytes(archive.wrapped));
    key.fill(0); privateKey.fill(0);
    const clear = open(fileKey, archive.box);
    fileKey.fill(0);
    const store = JSON.parse(gunzipSync(clear, { maxOutputLength: limit }));
    if (store.version !== 2 || !Array.isArray(store.prompts) || store.prompts.length > 5000 ||
        store.prompts.some(p => typeof p?.title !== "string" || typeof p.content !== "string" || !Array.isArray(p.versions))) throw new Error();
    return store;
  } catch { throw bad("Couldn’t open this backup. Check the original password and file."); }
}

export function portableBackups(storage, directory) {
  const config = path.join(directory, "backup-destination.json");
  let busy = false, warning = "";
  function load() {
    try { return JSON.parse(readFileSync(config, "utf8")); }
    catch (error) {
      if (error.code !== "ENOENT") warning = "Check your encrypted backup settings.";
      return null;
    }
  }
  function status() {
    const current = load();
    return { enabled: !!current, folder: current?.folder, last: current?.last, includeVault: current?.includeVault, warning };
  }
  function createArchive(current, store) {
    const data = Buffer.from(JSON.stringify(store));
    if (data.length > limit) throw bad("Library exceeds the encrypted backup size limit.");
    const key = randomBytes(32);
    try {
      const wrapped = publicEncrypt({ key: current.publicKey, oaepHash: "sha256" }, key);
      const archive = JSON.stringify({ format, recovery: current.recovery, wrapped: b64(wrapped), box: seal(key, gzipSync(data)) });
      if (archive.length > 120_000_000) throw bad("The compressed archive is too large to restore.");
      return archive;
    } finally { key.fill(0); }
  }
  function write(current) {
    const now = new Date().toISOString();
    const prefix = "Prompt Keeper " + now.replaceAll(":", "-") + " " + randomUUID().slice(0, 8);
    const archive = createArchive(current, storage.read().store);
    atomicWrite(path.join(current.folder, prefix + ".pkbackup"), archive);
    if (current.includeVault) {
      const { vault } = readVault(path.join(directory, "private.sqlite"));
      if (vault) atomicWrite(path.join(current.folder, prefix + " private.json"), JSON.stringify({ format: "prompt-keeper-private-vault", vault }));
    }
    atomicWrite(config, JSON.stringify({ ...current, last: now }));
    warning = "";
  }
  function daily() {
    if (busy) return;
    try {
      const current = load();
      if (current && !current.last?.startsWith(new Date().toISOString().slice(0, 10))) write(current);
    } catch { warning = "Encrypted backup failed. Check the destination in Backups."; }
  }
  async function change(input) {
    if (busy) throw bad("Wait for the current backup to finish.");
    busy = true;
    try {
      if (input.action === "export") {
        const keys = await setupKeys(input.password);
        const record = storage.read();
        if (input.revision !== record.revision) throw bad("The library changed. Close this window and export again.");
        return { archive: createArchive(keys, record.store) };
      }
      if (input.action === "enable") {
        const folder = input.folder;
        if (typeof folder !== "string" || !path.isAbsolute(folder) || !statSync(folder).isDirectory())
          throw bad("Choose an existing folder on this computer.");
        write({ folder: realpathSync(folder), includeVault: input.includeVault === true, ...await setupKeys(input.password) });
      } else if (input.action === "disable") {
        atomicWrite(config, "null"); warning = "";
      } else if (input.action === "now" && load()) write(load());
      else if (input.action === "review") {
        const store = await decrypt(input.archive, input.password);
        return { backup: storage.createBackup("manual", store) };
      } else throw bad("Choose an encrypted backup action.");
      return status();
    } catch (error) {
      if (error.status) throw error;
      throw bad("Couldn’t save the backup. Check the folder and available space.");
    } finally { busy = false; }
  }
  return { status, change, daily };
}
