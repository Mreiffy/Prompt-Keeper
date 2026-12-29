import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import path from "node:path";

const digest = text => createHash("sha256").update(text).digest("hex");
const newRevision = () => `"${digest(randomUUID())}"`;
const backupName = /^[0-9TZ.-]+_(daily|manual|before-restore|migration)_[a-f0-9-]+\.json\.gz$/;

// Older installations may have inherited the shell's umask. Check the opened object before changing its mode.
function protectExisting(file, directory = false) {
  if (process.platform === "win32") return; // LocalAppData inherits the user's Windows ACL.
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (info.uid !== process.getuid() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1))
      throw new Error("Prompt Keeper needs a data folder owned by your account.");
    const mode = directory ? 0o700 : 0o600;
    if ((info.mode & 0o777) !== mode) fchmodSync(fd, mode);
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function atomicWrite(target, data) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, data);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    renameSync(temporary, target);
    // Windows flushes the file handle but does not support fsync on directories.
    if (process.platform !== "win32") {
      const directory = openSync(path.dirname(target), "r");
      try { fsyncSync(directory); } finally { closeSync(directory); }
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

export class LibraryStorage {
  constructor(directory, { normalize, starter, clock = () => new Date() }) {
    this.directory = directory;
    this.file = path.join(directory, "library.sqlite");
    this.marker = path.join(directory, "sqlite-migration-complete");
    this.backups = path.join(directory, "backups");
    this.normalize = normalize;
    this.starter = starter;
    this.clock = clock;
    this.db = null;
    this.backupWarning = "";
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        const info = fstatSync(fd);
        if (info.uid !== process.getuid() || (info.mode & 0o022))
          throw new Error("Choose a Prompt Keeper data directory that only your OS account can write to.");
      } finally { closeSync(fd); }
    }
    mkdirSync(this.backups, { recursive: true, mode: 0o700 });
    protectExisting(this.backups, true);
    for (const file of ["prompts.json", "prompts.json.bak", "library.sqlite", "private.sqlite", "shared-device.sqlite", "local-browsers.sqlite"]) {
      protectExisting(path.join(directory, file));
      if (file.endsWith(".sqlite")) {
        for (const suffix of ["-wal", "-shm", "-journal"]) protectExisting(path.join(directory, file + suffix));
      }
    }
  }

  connect() {
    if (this.db) return this.db;
    if (!existsSync(this.file)) {
      if (existsSync(this.marker)) throw new Error("The database is missing. Recover a dated backup instead of re-importing the old library.");
      const legacy = path.join(this.directory, "prompts.json");
      let initial;
      if (existsSync(legacy)) {
        const parsed = JSON.parse(readFileSync(legacy, "utf8"));
        if (!Array.isArray(parsed?.prompts)) throw new Error("The original library is invalid. It has not been changed.");
        initial = this.normalize(parsed);
        this.createBackup("migration", initial);
      } else {
        initial = this.starter();
      }
      this.initialize(initial);
    }
    const db = new DatabaseSync(this.file);
    try {
      db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
      if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok" || !db.prepare("SELECT value FROM metadata WHERE key='revision'").get()) throw new Error("The local database needs recovery.");
      if (!existsSync(this.marker)) atomicWrite(this.marker, "1\n");
      this.db = db;
      return db;
    } catch (error) { db.close(); throw error; }
  }

  initialize(store) {
    const temporary = `${this.file}.${randomUUID()}.migration`;
    closeSync(openSync(temporary, "wx", 0o600));
    const db = new DatabaseSync(temporary);
    try {
      db.exec("PRAGMA synchronous=FULL; CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE prompts(id TEXT PRIMARY KEY, position INTEGER NOT NULL, payload TEXT NOT NULL); CREATE TABLE revisions(prompt_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(prompt_id,id)); BEGIN IMMEDIATE;");
      this.writeRows(db, this.normalize(store));
      db.prepare("INSERT INTO metadata VALUES('revision',?)").run(newRevision());
      db.exec("COMMIT");
      db.close();
      const fd = openSync(temporary, "r+"); try { fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, this.file);
      atomicWrite(this.marker, "1\n");
    } catch (error) {
      try { db.close(); } catch {}
      throw error;
    } finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }

  writeRows(db, store, partial = false) {
    const insert = "INSERT INTO prompts(id,position,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET ";
    const upsert = db.prepare(insert + (partial
      ? "payload=excluded.payload WHERE prompts.payload<>excluded.payload"
      : "position=excluded.position,payload=excluded.payload WHERE prompts.position<>excluded.position OR prompts.payload<>excluded.payload"));
    const insertRevision = db.prepare("INSERT OR IGNORE INTO revisions VALUES(?,?,?)");
    const versionIds = db.prepare("SELECT id FROM revisions WHERE prompt_id=?");
    let start = 0;
    if (partial) {
      start = db.prepare("SELECT coalesce(max(position),-1)+1 AS next FROM prompts").get().next;
    } else {
      const keep = new Set(store.prompts.map(prompt => prompt.id));
      for (const { id } of db.prepare("SELECT id FROM prompts").all()) if (!keep.has(id)) db.prepare("DELETE FROM prompts WHERE id=?").run(id);
    }
    store.prompts.forEach((prompt, index) => {
      const { versions = [], ...current } = prompt;
      if (versions.length) {
        const known = new Set(versionIds.all(prompt.id).map(row => row.id));
        for (const version of versions) if (!known.has(version.id)) insertRevision.run(prompt.id, version.id, JSON.stringify(version));
      }
      upsert.run(prompt.id, start + index, JSON.stringify({ ...current, versionIds: versions.map(version => version.id) }));
    });
  }

  revision() {
    return this.connect().prepare("SELECT value FROM metadata WHERE key='revision'").get().value;
  }

  // Stream current rows for compact indexes without loading revision history.
  *currentPrompts() {
    const rows = this.connect().prepare("SELECT payload FROM prompts ORDER BY position,id");
    for (const row of rows.iterate()) yield JSON.parse(row.payload);
  }

  read(ids) {
    const db = this.connect();
    db.exec("BEGIN");
    try {
      const record = this.readRows(db, ids);
      db.exec("COMMIT");
      return record;
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }

  readRows(db, ids) {
    const revision = this.revision();
    const selection = ids ? " IN (SELECT value FROM json_each(?))" : "";
    const args = ids ? [JSON.stringify(ids)] : [];
    const history = db.prepare("SELECT prompt_id,id,payload FROM revisions" + (ids ? " WHERE prompt_id" + selection : ""));
    const records = db.prepare("SELECT payload FROM prompts" + (ids ? " WHERE id" + selection : "") + " ORDER BY position,id");
    const versions = new Map();
    for (const row of history.iterate(...args)) {
      if (!versions.has(row.prompt_id)) versions.set(row.prompt_id, new Map());
      versions.get(row.prompt_id).set(row.id, JSON.parse(row.payload));
    }
    const prompts = records.all(...args).map(row => {
      const { versionIds, ...prompt } = JSON.parse(row.payload);
      return { ...prompt, versions: versionIds.map(id => {
        const version = versions.get(prompt.id)?.get(id);
        if (!version) throw new Error("A revision is missing. Recover the library from a backup.");
        return version;
      }) };
    });
    return { store: { version: 2, prompts }, revision };
  }

  write(store, expectedRevision, { partial = false } = {}) {
    const db = this.connect();
    db.exec("BEGIN IMMEDIATE");
    try {
      if (this.revision() !== expectedRevision) {
        const error = new Error("The library changed in another window."); error.status = 409; throw error;
      }
      // Validate new assignments against the final rows inside the transaction.
      // Existing duplicates can still be opened, edited and repaired individually.
      const assignments = new Set();
      const previous = db.prepare("SELECT json_extract(payload,'$.shortcut') AS shortcut FROM prompts WHERE id=?");
      for (const p of store.prompts) {
        if (p.shortcut && previous.get(p.id)?.shortcut !== p.shortcut) assignments.add(p.shortcut);
      }
      this.writeRows(db, store, partial);
      if (assignments.size) {
        const duplicate = db.prepare("SELECT json_extract(payload,'$.shortcut') AS shortcut FROM prompts WHERE shortcut IN (SELECT value FROM json_each(?)) GROUP BY shortcut HAVING count(*) > 1 LIMIT 1").get(JSON.stringify([...assignments]));
        if (duplicate) throw Object.assign(new Error(`Shortcut ${duplicate.shortcut} is taken. Choose another shortcut.`), { status: 422 });
      }
      if (partial && db.prepare("SELECT count(*) AS total FROM prompts").get().total > 5000) {
        const error = new Error("The library can hold up to 5,000 prompts."); error.status = 422; throw error;
      }
      db.prepare("UPDATE metadata SET value=? WHERE key='revision'").run(newRevision());
      const record = this.readRows(db, partial ? store.prompts.map(prompt => prompt.id) : undefined);
      db.exec("COMMIT");
      return record;
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }

  createBackup(reason, store = this.read().store) {
    const createdAt = this.clock().toISOString();
    const id = `${createdAt.replaceAll(":", "-")}_${reason}_${randomUUID()}.json.gz`;
    const text = JSON.stringify(store);
    const metadata = { id, createdAt, reason, promptCount: store.prompts.length, revisionCount: store.prompts.reduce((sum, prompt) => sum + (prompt.versions?.length || 0), 0), checksum: digest(text) };
    atomicWrite(path.join(this.backups, id), gzipSync(JSON.stringify({ format: "prompt-keeper-backup", version: 1, ...metadata, store })));
    atomicWrite(path.join(this.backups, `${id}.meta.json`), JSON.stringify(metadata));
    return metadata;
  }

  listBackups() {
    return readdirSync(this.backups).filter(name => name.endsWith(".meta.json") && backupName.test(name.slice(0, -10))).flatMap(name => {
      try {
        const metadata = JSON.parse(readFileSync(path.join(this.backups, name), "utf8"));
        const valid = metadata.id === name.slice(0, -10) && typeof metadata.createdAt === "string" && Number.isFinite(Date.parse(metadata.createdAt)) && Number.isInteger(metadata.promptCount) && metadata.promptCount >= 0 && Number.isInteger(metadata.revisionCount) && metadata.revisionCount >= 0 && /^[a-f0-9]{64}$/.test(metadata.checksum);
        return valid && existsSync(path.join(this.backups, metadata.id)) ? [{ id: metadata.id, createdAt: metadata.createdAt, reason: metadata.reason, promptCount: metadata.promptCount, revisionCount: metadata.revisionCount, checksum: metadata.checksum }] : [];
      } catch { return []; }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  readBackup(id) {
    if (!backupName.test(id)) throw new Error("Invalid backup.");
    const backup = JSON.parse(gunzipSync(readFileSync(path.join(this.backups, id)), { maxOutputLength: 512_000_000 }).toString("utf8"));
    if (backup.format !== "prompt-keeper-backup" || backup.version !== 1 || backup.id !== id || !Array.isArray(backup.store?.prompts) || backup.store.prompts.some(prompt => !prompt || typeof prompt.title !== "string" || typeof prompt.content !== "string" || !Array.isArray(prompt.versions)) || digest(JSON.stringify(backup.store)) !== backup.checksum) throw new Error("This backup could not be verified. Nothing was changed.");
    return backup;
  }

  dailyBackup() {
    try {
      const day = this.clock().toISOString().slice(0, 10);
      if (this.dailyId && this.dailyId.startsWith(day) && existsSync(path.join(this.backups, this.dailyId)) && existsSync(path.join(this.backups, this.dailyId + ".meta.json"))) return;
      const existing = this.listBackups().find(backup => backup.reason === "daily" && backup.createdAt.startsWith(day));
      this.dailyId = (existing || this.createBackup("daily")).id;
      this.backupWarning = "";
    } catch { this.backupWarning = "Automatic backup failed. Your library is still available; export a copy and check disk space."; }
  }

  recover(store) {
    this.close();
    const quarantine = path.join(this.directory, `recovery-original-${randomUUID()}`);
    mkdirSync(quarantine, { mode: 0o700 });
    for (const file of [this.file, `${this.file}-wal`, `${this.file}-shm`]) if (existsSync(file)) renameSync(file, path.join(quarantine, path.basename(file)));
    this.initialize(store);
    return this.read();
  }

  close() { if (this.db) { this.db.close(); this.db = null; } }
}
