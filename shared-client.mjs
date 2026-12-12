import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const defaultOrigin = "https://prompt-keeper-banks.mreiffy.chatgpt.site";
// Only these user-selected fields cross the device boundary.
const fields = {
  home: [],
  pair: ["code"],
  disconnect: [],
  createBank: ["id", "name"],
  bank: ["bank"],
  invite: ["bank", "person", "role"],
  setRole: ["bank", "person", "role"],
  accept: ["invite", "code"],
  dismiss: ["invite"],
  removeFriend: ["person"],
  prompt: ["bank", "id"],
  savePrompt: ["bank", "id", "revision", "title", "content", "kind"],
  removePrompt: ["bank", "id", "revision"],
  leave: ["bank"],
  removeMember: ["bank", "person"],
  setPaused: ["bank", "paused"],
  deleteBank: ["bank"]
};

export function sharedBanksClient(directory) {
  const root = new URL(process.env.PROMPT_KEEPER_SHARING_URL || defaultOrigin);
  if (
    (root.protocol !== "https:" &&
      !(root.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(root.hostname))) ||
    root.username ||
    root.password
  ) {
    throw new Error("Use HTTPS or a loopback URL for the sharing service.");
  }
  const origin = root.origin,
    file = path.join(directory, "shared-device.sqlite");
  let db;
  function deviceStore() {
    if (db) return db;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    closeSync(openSync(file, "a", 0o600));
    db = new DatabaseSync(file);
    db.exec(
      "PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS devices(origin TEXT PRIMARY KEY, token TEXT NOT NULL, connected INTEGER NOT NULL DEFAULT 0)"
    );
    db.exec("CREATE TABLE IF NOT EXISTS pending_revocations(origin TEXT NOT NULL, handle TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(origin,handle))");
    return db;
  }
  const setup = () => ({ connected: false, connectUrl: origin + "/connect" });
  let retrying;
  async function revokePending(store) {
    store.prepare("DELETE FROM pending_revocations WHERE expires<=?").run(Date.now());
    const handles = store.prepare("SELECT handle FROM pending_revocations WHERE origin=? ORDER BY expires LIMIT 8").all(origin);
    await Promise.all(handles.map(async ({ handle }) => {
      try {
        const response = await fetch(origin + "/v1/device/revoke", {
          method: "POST", body: handle, redirect: "error", signal: AbortSignal.timeout(3000)
        });
        if (response.ok && (await response.json()).revoked === true)
          store.prepare("DELETE FROM pending_revocations WHERE origin=? AND handle=?").run(origin, handle);
      } catch { /* The revocation-only receipt is retried when sharing is next opened. */ }
    }));
  }
  function retry(store) {
    retrying ??= revokePending(store).finally(() => { retrying = null; });
    return retrying;
  }
  function queueDisconnect(store, token) {
    const handle = createHash("sha256").update(token).digest("hex");
    store.exec("BEGIN IMMEDIATE");
    try {
      store.prepare("INSERT OR IGNORE INTO pending_revocations VALUES (?,?,?)").run(origin, handle, Date.now() + 90 * 86400000);
      store.prepare("DELETE FROM devices WHERE origin=? AND token=?").run(origin, token);
      store.exec("COMMIT");
    } catch (e) { store.exec("ROLLBACK"); throw e; }
  }
  return async function request(data) {
    if (!data || !Object.hasOwn(fields, data.action))
      return { status: 422, body: { error: "Unknown shared bank action." } };
    if (!existsSync(file) && ["home", "disconnect"].includes(data.action))
      return { status: 200, body: setup() };
    const store = deviceStore();
    if (data.action === "pair")
      store
        .prepare("INSERT OR IGNORE INTO devices(origin,token) VALUES (?,?)")
        .run(origin, randomBytes(32).toString("hex"));
    const device = store.prepare("SELECT * FROM devices WHERE origin=?").get(origin);
    if (data.action === "disconnect" && device) {
      queueDisconnect(store, device.token);
    }
    if (["home", "pair", "disconnect"].includes(data.action)) await retry(store);
    if (data.action === "disconnect" || (!device?.connected && data.action !== "pair")) {
      const body = setup();
      if (store.prepare("SELECT 1 FROM pending_revocations WHERE origin=? LIMIT 1").get(origin)) body.revocationPending = true;
      return { status: ["home", "disconnect"].includes(data.action) ? 200 : 401, body };
    }
    const payload = { action: data.action };
    for (const field of fields[data.action]) if (Object.hasOwn(data, field)) payload[field] = data[field];
    try {
      const response = await fetch(origin + "/v1", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + device.token },
        body: JSON.stringify(payload)
      });
      const body = await response.json();
      if (response.ok && !store.prepare("SELECT 1 FROM devices WHERE origin=? AND token=?").get(origin, device.token)) {
        // The user disconnected while this request was pending. A late pairing must also be revoked.
        if (data.action === "pair") {
          queueDisconnect(store, device.token);
          await retry(store);
        }
        return { status: 401, body: { ...setup(), error: "This computer was disconnected." } };
      }
      if (response.ok && data.action === "pair")
        store.prepare("UPDATE devices SET connected=1 WHERE origin=? AND token=?").run(origin, device.token);
      if (response.status === 401) {
        store.prepare("DELETE FROM devices WHERE origin=? AND token=?").run(origin, device.token);
        return {
          status: data.action === "home" ? 200 : 401,
          body: { ...setup(), error: "Connect this computer to shared banks." }
        };
      }
      return { status: response.status, body };
    } catch {
      return {
        status: 503,
        body: { error: "Couldn’t reach shared banks. Check your connection and try again." }
      };
    }
  };
}
