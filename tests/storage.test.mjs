import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { LibraryStorage } from "../storage.mjs";
import { fixtures, mutationHeaders, localFetch as fetch, startTestServer } from "./helpers.mjs";

const clone = value => structuredClone(value);
const version = (id, content = "original") => ({ id, label: id, createdAt: "2025-01-02T03:04:05.000Z", updatedAt: "2025-02-03T04:05:06.000Z", title: "Historic", content, collection: "Research", tags: ["old"], notes: "note" });
const options = clock => ({ normalize: clone, starter: () => ({ version: 2, prompts: [] }), ...(clock ? { clock } : {}) });

async function storeTest(t, clock) {
  const dir = await mkdtemp(path.join(tmpdir(), "prompt-storage-"));
  const storage = new LibraryStorage(dir, options(clock));
  t.after(async () => { storage.close(); await rm(dir, { recursive: true, force: true }); });
  return { dir, storage };
}

async function serverTest(t) {
  const server = await startTestServer({ tools: false });
  t.after(() => server.stop());
  return server;
}

async function request(server, route, init) {
  const response = await fetch(`${server.base}${route}`, init);
  const body = response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text();
  return { response, body };
}

test("legacy migration preserves bytes and dates, reopens, and keeps revisions immutable", async t => {
  const { dir, storage } = await storeTest(t);
  const prompt = { ...clone(fixtures[0]), lastUsedAt: "2025-12-01T12:00:00.000Z", deletedAt: "2026-03-01T00:00:00.000Z", versions: [version("v1"), version("v2")] };
  const legacy = `  ${JSON.stringify({ version: 2, prompts: [prompt] }, null, 2)}\n`;
  await writeFile(path.join(dir, "prompts.json"), legacy);
  const initial = storage.read();
  assert.deepEqual(initial.store.prompts, [prompt]);
  assert.equal(await readFile(path.join(dir, "prompts.json"), "utf8"), legacy);
  if (process.platform !== "win32") assert.equal((await stat(storage.file)).mode & 0o777, 0o600);
  assert.equal(storage.listBackups().filter(b => b.reason === "migration").length, 1);
  const changed = clone(initial.store);
  changed.prompts[0].versions[0].content = "attempted overwrite";
  changed.prompts[0].title = "Updated";
  const saved = storage.write(changed, initial.revision);
  assert.equal(saved.store.prompts[0].versions[0].content, "original");
  storage.close();
  assert.deepEqual(storage.read(), saved);
});

test("stale revision is rejected atomically inside the transaction", async t => {
  const { storage } = await storeTest(t);
  const initial = storage.read();
  const saved = storage.write({ version: 2, prompts: [{ ...clone(fixtures[0]), versions: [version("saved")] }] }, initial.revision);
  assert.throws(() => storage.write({ version: 2, prompts: [{ ...clone(fixtures[1]), versions: [version("stale")] }] }, initial.revision), { status: 409 });
  assert.deepEqual(storage.read(), saved);
  assert.equal(storage.db.prepare("SELECT count(*) AS count FROM revisions WHERE id='stale'").get().count, 0);
});

test("a missing migrated database never silently reloads stale legacy JSON", async t => {
  const { storage, dir } = await storeTest(t);
  await writeFile(path.join(dir, "prompts.json"), JSON.stringify({ version: 2, prompts: [clone(fixtures[0])] }));
  const original = storage.read();
  const updated = clone(original.store); updated.prompts[0].title = "Newer than the legacy file";
  const saved = storage.write(updated, original.revision);
  const backup = storage.createBackup("manual");
  storage.close(); await rename(storage.file, path.join(dir, "missing-original.sqlite"));
  assert.throws(() => storage.read(), /database is missing/);
  assert.deepEqual(storage.recover(storage.readBackup(backup.id).store).store, saved.store);
});

test("daily backups use UTC days and manual snapshots have verified metadata", async t => {
  let now = new Date("2026-07-03T23:59:59.000Z");
  const { storage } = await storeTest(t, () => now);
  const initial = storage.read();
  storage.write({ version: 2, prompts: [{ ...clone(fixtures[0]), versions: [version("v1")] }] }, initial.revision);
  storage.dailyBackup(); storage.dailyBackup();
  now = new Date("2026-07-04T00:00:00.000Z");
  storage.dailyBackup();
  const manual = storage.createBackup("manual");
  assert.equal(storage.listBackups().filter(b => b.reason === "daily").length, 2);
  assert.equal(manual.createdAt, now.toISOString());
  assert.equal(manual.promptCount, 1);
  assert.equal(manual.revisionCount, 1);
  assert.match(manual.checksum, /^[a-f0-9]{64}$/);
  assert.deepEqual(storage.readBackup(manual.id).store, storage.read().store);
});

test("backups reject tampering and traversal", async t => {
  const { storage } = await storeTest(t);
  const backup = storage.createBackup("manual");
  assert.throws(() => storage.readBackup("../library.sqlite"));
  const file = path.join(storage.backups, backup.id);
  const envelope = JSON.parse(gunzipSync(await readFile(file)));
  envelope.store.prompts.push(clone(fixtures[0]));
  await writeFile(file, gzipSync(JSON.stringify(envelope)));
  assert.throws(() => storage.readBackup(backup.id), /verified/);
});

test("backup preview, authorization and restore preserve current-only prompts and history", async t => {
  const server = await serverTest(t);
  let state = await server.state();
  const original = state.store.prompts[0];
  let result = await request(server, "/api/backups", { method: "POST", headers: mutationHeaders(state), body: "{}" });
  assert.equal(result.response.status, 201);
  const backup = result.body.backup;
  assert.equal(backup.reason, "manual");
  assert.equal(backup.promptCount, 2);
  const newPrompt = { ...clone(fixtures[0]), id: "current-only", versions: [version("current-history")] };
  result = await request(server, "/api/state", { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify({ changes: [{ ...original, title: "Changed", versions: [version("new-history")] }, newPrompt] }) });
  assert.equal(result.response.status, 200);
  state = { ...result.body, meta: state.meta };
  const route = `/api/backups/${encodeURIComponent(backup.id)}`;
  const preview = await request(server, route);
  assert.equal(preview.response.status, 200);
  assert.equal(preview.body.recovering, false);
  assert.equal(preview.body.libraryRevision, state.revision);
  assert.deepEqual(Object.fromEntries(preview.body.prompts.map(p => [p.id, p.status])), { one: "change", two: "unchanged", "current-only": "trash" });
  assert.equal(preview.body.backup.promptCount, 2);
  assert.equal((await request(server, `${route}/restore`, { method: "POST", headers: mutationHeaders(state, { "If-Match": '"stale"' }), body: "{}" })).response.status, 409);
  assert.equal((await request(server, `${route}/restore`, { method: "POST", headers: { "Content-Type": "application/json", "If-Match": state.revision }, body: "{}" })).response.status, 403);
  assert.equal((await request(server, `${route}/restore`, { method: "POST", headers: mutationHeaders(state, { Origin: "https://example.com" }), body: "{}" })).response.status, 403);
  result = await request(server, `${route}/restore`, { method: "POST", headers: mutationHeaders(state), body: "{}" });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.store.prompts.find(p => p.id === "one").title, original.title);
  assert.ok(result.body.store.prompts.find(p => p.id === "one").versions.some(v => v.id === "new-history"));
  const preserved = result.body.store.prompts.find(p => p.id === "current-only");
  assert.ok(preserved.deletedAt);
  assert.ok(preserved.versions.some(v => v.id === "current-history"));
  const list = (await request(server, "/api/backups")).body;
  assert.ok(list.backups.some(b => b.reason === "before-restore" && b.promptCount === 3));
  assert.equal(list.libraryRevision, result.body.revision);
  assert.equal(list.sessionToken, state.meta.sessionToken);
  assert.equal((await request(server, "/api/backups/%2e%2e%2Flibrary.sqlite")).response.status, 422);
});

test("corrupt records can be recovered via backup while preserving the damaged database", async t => {
  const server = await serverTest(t);
  const state = await server.state();
  const made = await request(server, "/api/backups", { method: "POST", headers: mutationHeaders(state), body: "{}" });
  const db = new DatabaseSync(path.join(server.data, "library.sqlite"));
  db.prepare("UPDATE prompts SET payload=? WHERE id=?").run("{broken", "one");
  db.close();
  const list = (await request(server, "/api/backups")).body;
  assert.equal(list.libraryRevision, "unavailable");
  const route = `/api/backups/${encodeURIComponent(made.body.backup.id)}`;
  const preview = (await request(server, route)).body;
  assert.equal(preview.recovering, true);
  assert.equal(preview.libraryRevision, "unavailable");
  const restored = await request(server, `${route}/restore`, { method: "POST", headers: mutationHeaders(state, { "If-Match": "unavailable" }), body: "{}" });
  assert.equal(restored.response.status, 200);
  assert.deepEqual(restored.body.store, state.store);
  const quarantine = (await readdir(server.data)).find(name => name.startsWith("recovery-original-"));
  assert.ok(quarantine);
  const damaged = new DatabaseSync(path.join(server.data, quarantine, "library.sqlite"), { readOnly: true });
  try { assert.equal(damaged.prepare("SELECT payload FROM prompts WHERE id='one'").get().payload, "{broken"); } finally { damaged.close(); }
});

test("large accumulated history survives small delta saves", async t => {
  const server = await serverTest(t);
  let state = await server.state();
  const ids = [];
  for (let batch = 0; batch < 5; batch++) {
    const versions = Array.from({ length: 10 }, (_, i) => {
      const id = `large-${batch}-${i}`; ids.push(id);
      return version(id, String(batch * 10 + i).padStart(2, "0") + "x".repeat(180_000));
    });
    const body = JSON.stringify({ changes: [{ ...state.store.prompts[0], versions }] });
    assert.ok(Buffer.byteLength(body) < 8_000_000);
    const result = await request(server, "/api/state", { method: "PUT", headers: mutationHeaders(state), body });
    assert.equal(result.response.status, 200);
    state = { ...result.body, meta: state.meta };
  }
  assert.ok(Buffer.byteLength(JSON.stringify(state.store)) > 8_000_000);
  const small = JSON.stringify({ changes: [{ ...state.store.prompts[0], favorite: true, versions: [] }] });
  assert.ok(Buffer.byteLength(small) < 8_000_000);
  const result = await request(server, "/api/state", { method: "PUT", headers: mutationHeaders(state), body: small });
  assert.equal(result.response.status, 200);
  const saved = result.body.store.prompts.find(p => p.id === "one");
  assert.equal(saved.favorite, true);
  assert.deepEqual(new Set(saved.versions.map(v => v.id)), new Set(ids));
  assert.equal(saved.versions.length, 50);

  const headers = mutationHeaders({ ...state, revision: result.body.revision }, { "X-Prompt-Keeper-Response": "changes" });
  const body = JSON.stringify({ changes: [{ ...saved, favorite: false, versions: [] }] });
  const compact = await request(server, "/api/state", { method: "PUT", headers, body });
  assert.equal(compact.response.status, 200);
  assert.ok(Buffer.byteLength(JSON.stringify(compact.body)) < 5000);
  assert.deepEqual(compact.body.changes.map(p => p.id), ["one"]);
  assert.deepEqual(compact.body.changes[0].versions, saved.versions.map(({ id }) => ({ id })));
  const current = await server.state();
  assert.equal(current.revision, compact.body.revision);
  assert.deepEqual(current.store.prompts, [{ ...saved, favorite: false }, result.body.store.prompts[1]]);
});

test("conditional refresh follows compact edits and stale writes cannot replace them", async t => {
  const server = await serverTest(t);
  const state = await server.state();
  const refresh = revision => request(server, "/api/state", { headers: { "If-None-Match": revision } });
  const cached = await refresh(state.revision);
  assert.equal(cached.response.status, 304);
  assert.equal(cached.body, "");
  const save = () => request(server, "/api/state", {
    method: "PUT", headers: mutationHeaders(state, { "X-Prompt-Keeper-Response": "changes" }),
    body: JSON.stringify({ changes: [{ ...state.store.prompts[1], title: "Revised" }, { ...fixtures[0], id: "new" }] }),
  });
  const saved = await save();
  assert.equal(saved.response.status, 200);
  assert.deepEqual(saved.body.changes.map(p => p.id), ["two", "new"]);
  assert.equal(saved.body.changes[0].versions[0].title, fixtures[1].title);
  assert.equal((await save()).response.status, 409);
  const latest = await refresh(state.revision);
  assert.equal(latest.response.status, 200);
  assert.equal(latest.body.revision, saved.body.revision);
  assert.deepEqual(latest.body.store.prompts, [state.store.prompts[0], ...saved.body.changes]);
  assert.equal((await refresh(saved.body.revision)).response.status, 304);
});

test("a partial write past the library limit rolls back the entire batch", async t => {
  const { storage } = await storeTest(t);
  const prompts = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), content: "original", versions: [] }));
  const full = storage.write({ version: 2, prompts }, storage.revision());
  const changes = [{ id: "0", content: "changed" }, { id: "extra", content: "new" }];
  assert.throws(() => storage.write({ prompts: changes }, full.revision, { partial: true }), { status: 422 });
  assert.equal(storage.revision(), full.revision);
  assert.deepEqual(storage.read(["0", "extra"]).store.prompts, [prompts[0]]);
});

test("encrypted folder backups are opt-in, portable across computers and reviewed before restoring", async t => {
  const first = await serverTest(t), second = await serverTest(t);
  const post = async (server, data) => request(server, "/api/portable", {
    method: "POST", headers: mutationHeaders(await server.state()), body: JSON.stringify(data)
  });
  const password = "test backup phrase";
  assert.equal((await request(first, "/api/portable")).body.enabled, false);
  const state = await first.state();
  const updated = { ...state.store.prompts[1], title: "Keep me encrypted", pinned: true, shortcut: "/keep" };
  await request(first, "/api/state", { method:"PUT", headers:mutationHeaders(state), body:JSON.stringify({changes:[updated]}) });
  const run = await post(first, { action:"enable", folder:first.directory, password });
  assert.equal(run.response.status, 200);
  assert.equal(run.body.enabled, true);
  assert.ok(!JSON.stringify(run.body).includes(password));
  assert.ok(!(await readFile(path.join(first.data, "backup-destination.json"),"utf8")).includes(password));
  const filename = (await readdir(first.directory)).find(f => f.endsWith(".pkbackup"));
  const text = await readFile(path.join(first.directory, filename), "utf8");
  assert.ok(!text.includes(updated.title));
  const archive = JSON.parse(text), original = await second.state();
  assert.equal((await post(second, { action:"review", archive, password:"mistake" })).response.status, 422);
  const result = await post(second, { action:"review", archive, password });
  assert.equal(result.response.status, 200);
  assert.equal((await second.state()).revision, original.revision);
  const review = await request(second, "/api/backups/" + result.body.backup.id);
  assert.equal(review.body.prompts[1].status, "change");
  const restored = await request(second, "/api/backups/" + result.body.backup.id + "/restore", {
    method:"POST", headers:mutationHeaders(original), body:"{}"
  });
  assert.equal(restored.response.status, 200);
  assert.equal(restored.body.store.prompts[1].shortcut, "/keep");
  assert.equal(restored.body.store.prompts[1].pinned, true);
  assert.equal((await post(first, {action:"now"})).response.status, 200);
  assert.equal((await readdir(first.directory)).filter(f => f.endsWith(".pkbackup")).length, 2);
  assert.equal((await post(first,{action:"disable"})).body.enabled, false);
  assert.equal((await post(first,{action:"now"})).response.status, 422);
});

test("new shortcuts are unique across whole-library and compact saves, including Trash", async t => {
  const server = await serverTest(t);
  const state = await server.state();
  const [a,b] = state.store.prompts;
  const put = (body, revision, compact=false) => request(server, "/api/state", {
    method:"PUT", headers:mutationHeaders(revision,compact ? {"X-Prompt-Keeper-Response":"changes"} : {}), body:JSON.stringify(body)
  });
  const taken = {...a, shortcut:"/brief", deletedAt:"2026-01-03T00:00:00.000Z"};
  const duplicate = {...b, shortcut:"/brief", notes:"must roll back"};
  assert.equal((await put({prompts:[taken,duplicate]},state)).response.status,422);
  assert.equal((await server.state()).revision,state.revision);
  assert.equal((await put({changes:[taken]},state,true)).response.status,200);
  const first = await server.state();
  const rejected = await put({changes:[duplicate]},first,true);
  assert.equal(rejected.response.status,422);
  assert.match(rejected.body.error,/shortcut/i);
  assert.deepEqual((await server.state()).store,first.store);
  assert.equal((await put({changes:[a,duplicate]},first,true)).response.status,200);
});

test("color labels are optional, limited to the palette and included in backup review and restore", async t => {
  const server = await serverTest(t);
  const put = async body => {
    const result = await request(server, "/api/state", {
      method: "PUT", headers: mutationHeaders(await server.state()), body: JSON.stringify(body),
    });
    assert.equal(result.response.status, 200);
    return (await server.state()).store.prompts;
  };
  const [one, two] = (await server.state()).store.prompts;
  assert.ok(!("color" in one));
  const palette = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
  const invalid = ["", "violet", "RED", 'red" style="display:none', ["blue"], { value: "blue" }, 1, null];
  const prompts = [...palette, ...invalid].map((color, index) => ({ ...one, id: "color-" + index, color }));
  const saved = await put({ prompts: [one, two, ...prompts] });
  assert.deepEqual(saved.slice(2, 10).map(p => p.color), palette);
  assert.ok(saved.slice(10).every(p => !("color" in p)));

  const made = await request(server, "/api/backups", { method: "POST", headers: mutationHeaders(await server.state()), body: "{}" });
  const route = "/api/backups/" + made.body.backup.id;
  await put({ changes: [{ ...one, color: "green" }, { ...saved[2], color: "blue" }, { ...saved[3], color: null }] });
  const preview = (await request(server, route)).body;
  assert.deepEqual(preview.prompts.filter(p => p.status === "change").map(p => p.colorChange),
    [["green", ""], ["blue", "red"], ["", "orange"]]);
  const restored = await request(server, route + "/restore", { method: "POST", headers: mutationHeaders(await server.state()), body: "{}" });
  assert.equal(restored.response.status, 200);
  assert.deepEqual(restored.body.store.prompts, saved);
});

test("history-only restore preserves newer content, usage, order and unrelated prompts", async t => {
  const server = await serverTest(t);
  const state = await server.state();
  const [one,two] = state.store.prompts;
  const local = {...one,title:"Updated text",color:"green",useCount:12,lastUsedAt:"2026-01-02T10:00:00.000Z",versions:[version("local")]};
  await request(server,"/api/state",{method:"PUT",headers:mutationHeaders(state),body:JSON.stringify({changes:[local]})});
  const before = await server.state();
  const storage = new LibraryStorage(server.data, options());
  const backup = storage.createBackup("manual",{version:2,prompts:[
    {...one,versions:[version("missing"),version("local","ignore conflicting copy"),version("missing")]},
    {...two,id:"older"}
  ]});
  const route = "/api/backups/"+backup.id;
  const preview = (await request(server,route)).body;
  assert.equal(preview.prompts.find(p=>p.id==="one").missingRevisions,1);
  assert.deepEqual(preview.prompts.map(p=>p.status),["change","add","trash"]);
  const restore = revision => request(server,route+"/restore",{method:"POST",headers:mutationHeaders(revision),body:JSON.stringify({historyOnly:true})});
  assert.equal((await restore(state)).response.status,409);
  assert.deepEqual((await server.state()).store,before.store);
  assert.equal((await restore(before)).response.status,200);
  const after = await server.state();
  const saved = after.store.prompts[0];
  assert.equal(saved.versions.length,before.store.prompts[0].versions.length+1);
  assert.equal(saved.versions.find(v=>v.id==="local").content,"original");
  assert.deepEqual({...saved,versions:before.store.prompts[0].versions},before.store.prompts[0]);
  assert.deepEqual(after.store.prompts.slice(1),before.store.prompts.slice(1));
  assert.equal((await request(server,route)).body.prompts[0].missingRevisions,0);
  assert.equal((await restore(after)).response.status,200);
  assert.equal((await server.state()).revision,after.revision);
});

test("full restores skip conflicting shortcuts without losing prompts, history or current owners", async t => {
  const [a,b] = fixtures;
  const server = await startTestServer({ prompts:[
    { ...a, shortcut:"/mine", versions:[version("local")] },
    { ...b, shortcut:"/brief" },
    { ...a, id:"trash", deletedAt:"2026-01-01T00:00:00.000Z", shortcut:"/trash" },
    { ...a, id:"owner", shortcut:"/keep" },
  ] });
  t.after(() => server.stop());
  const storage = new LibraryStorage(server.data,{});
  const backup = storage.createBackup("manual", { version:2, prompts:[
    { ...a, title:"Revised title", shortcut:"/brief", versions:[version("archive")] },
    { ...b, id:"add", shortcut:"/trash" },
    { ...b, id:"legacy1", shortcut:"/duplicate" },
    { ...a, id:"legacy2", shortcut:"/duplicate" },
    { ...b, id:"contender", shortcut:"/keep" },
    { ...a, id:"owner", shortcut:"/keep" },
    { ...b, id:"fresh", shortcut:"/available" },
  ] });
  const route = "/api/backups/" + backup.id;
  const original = await server.state();
  const review = (await request(server,route)).body;
  assert.deepEqual(review.prompts.filter(p => p.skippedShortcut).map(p=>[p.id,p.skippedShortcut]), [
    ["one","/brief"], ["add","/trash"], ["legacy1","/duplicate"], ["legacy2","/duplicate"], ["contender","/keep"],
  ]);
  assert.equal(review.prompts[0].keptShortcut, "/mine");
  assert.equal((await server.state()).revision, original.revision);
  const restore = (state, historyOnly) => request(server,route+"/restore",{
    method:"POST", headers:mutationHeaders(state), body:JSON.stringify({historyOnly}),
  });
  assert.equal((await restore(original,true)).response.status, 200);
  const history = await server.state();
  assert.equal(history.store.prompts[0].shortcut,"/mine");
  assert.equal(history.store.prompts[0].title,a.title);
  assert.equal(history.store.prompts[0].versions.length,2);
  assert.deepEqual(history.store.prompts.slice(1),original.store.prompts.slice(1));
  assert.equal((await restore(original,false)).response.status,409);
  const full = await restore(history,false);
  assert.equal(full.response.status,200,full.body.error);
  const rows = new Map(full.body.store.prompts.map(p=>[p.id,p]));
  assert.equal(rows.size,9);
  assert.equal(rows.get("one").shortcut,"/mine");
  assert.equal(rows.get("one").title,"Revised title");
  for (const id of ["local","archive"]) assert.ok(rows.get("one").versions.some(v=>v.id===id));
  assert.ok(rows.get("two").deletedAt);
  assert.equal(rows.get("two").shortcut,"/brief");
  assert.equal(rows.get("trash").shortcut,"/trash");
  assert.equal(rows.get("owner").shortcut,"/keep");
  assert.equal(rows.get("fresh").shortcut,"/available");
  for (const id of ["add","legacy1","legacy2","contender"]) {
    assert.ok(rows.get(id).content);
    assert.equal(rows.get(id).shortcut,undefined);
  }
  assert.ok(storage.listBackups().some(b=>b.reason==="before-restore"));
  const finalReview = (await request(server,route)).body;
  assert.ok(finalReview.prompts.every(p=>p.status==="unchanged"));
  assert.equal((await restore(await server.state(),false)).body.revision,full.body.revision);
});
