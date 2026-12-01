import { randomUUID } from "node:crypto";
import { chmodSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const emptyRevision = '"empty"';

function encoded(value, bytes) {
  if (typeof value !== "string" || !value.length || value.length % 4 !== 0) return false;
  const decoded = Buffer.from(value, "base64");
  return decoded.toString("base64") === value && (bytes === undefined ? decoded.length >= 16 : decoded.length === bytes);
}

function sealed(value, bytes) {
  return value && encoded(value.iv, 12) && encoded(value.ciphertext, bytes) &&
    Object.keys(value).every(key => key === "iv" || key === "ciphertext");
}

export function validVault(vault) {
  return vault?.version === 1 && typeof vault.id === "string" &&
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(vault.id) &&
    ["password", "pin"].includes(vault.method) && encoded(vault.salt, 16) &&
    sealed(vault.wrappedKey, 48) && sealed(vault.contents) &&
    Object.keys(vault).every(key => ["version", "id", "method", "salt", "wrappedKey", "contents"].includes(key));
}

function openVaultFile(file) {
  const db = new DatabaseSync(file);
  try {
    chmodSync(file, 0o600);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS vault (id INTEGER PRIMARY KEY CHECK(id = 1), revision TEXT NOT NULL, envelope TEXT NOT NULL)");
    return db;
  } catch (error) { db.close(); throw error; }
}

export function readVault(file) {
  if (!existsSync(file)) return { revision: emptyRevision, vault: null };
  const db = openVaultFile(file);
  try {
    const row = db.prepare("SELECT revision, envelope FROM vault WHERE id=1").get();
    if (!row) return { revision: emptyRevision, vault: null };
    const vault = JSON.parse(row.envelope);
    if (!validVault(vault)) throw new Error("Unreadable private vault");
    return { revision: row.revision, vault };
  } finally { db.close(); }
}

export function writeVault(file, vault, expectedRevision) {
  const db = openVaultFile(file);
  try {
    const revision = '"' + randomUUID() + '"';
    const envelope = JSON.stringify(vault);
    const result = expectedRevision === emptyRevision
      ? db.prepare("INSERT OR IGNORE INTO vault (id, revision, envelope) VALUES (1, ?, ?)").run(revision, envelope)
      : db.prepare("UPDATE vault SET revision=?, envelope=? WHERE id=1 AND revision=?").run(revision, envelope, expectedRevision);
    return result.changes === 1 ? revision : null;
  } finally { db.close(); }
}
