import { randomBytes } from "node:crypto";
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
  invite: ["bank", "person"],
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
    mkdirSync(directory, { recursive: true });
    closeSync(openSync(file, "a", 0o600));
    db = new DatabaseSync(file);
    db.exec(
      "PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS devices(origin TEXT PRIMARY KEY, token TEXT NOT NULL, connected INTEGER NOT NULL DEFAULT 0)"
    );
    return db;
  }
  const setup = () => ({ connected: false, connectUrl: origin + "/connect" });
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
    if (!device?.connected && data.action !== "pair")
      return { status: ["home", "disconnect"].includes(data.action) ? 200 : 401, body: setup() };
    if (data.action === "disconnect") {
      store.prepare("DELETE FROM devices WHERE origin=? AND token=?").run(origin, device.token);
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
      if (data.action === "disconnect") return { status: 200, body: setup() };
      const body = await response.json();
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
      if (data.action === "disconnect") return { status: 200, body: setup() };
      return {
        status: 503,
        body: { error: "Couldn’t reach shared banks. Check your connection and try again." }
      };
    }
  };
}
