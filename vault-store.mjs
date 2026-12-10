import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { validVault } from "./vault-format.js";
export { validVault };

const emptyRevision = '"empty"';

function openVaultFile(file) {
  closeSync(openSync(file, "a", 0o600));
  const db = new DatabaseSync(file);
  try {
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
