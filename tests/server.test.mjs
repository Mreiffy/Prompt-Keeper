import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createLocalAccess, listenerProof, readControlKey } from "../local-access.mjs";
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mutationHeaders, localFetch as fetch, startTestServer } from "./helpers.mjs";

test("private desktop API safety and persistence", async (t) => {
  const server = await startTestServer();
  t.after(() => server.stop());
  const get = (url, options) => fetch(`${server.base}${url}`, options);
  let state = await server.state();
  const put = (body, headers = mutationHeaders(state)) => get("/api/state", { method: "PUT", headers, body: JSON.stringify(body) });
  const run = (body) => get("/api/run", { method: "POST", headers: mutationHeaders(state), body: JSON.stringify(body) });

  await t.test("loads a versioned library and accurate CLI availability", async () => {
    assert.equal(state.store.prompts.length, 2);
    assert.match(state.revision, /^"[a-f0-9]{64}"$/);
    assert.deepEqual(state.meta.tools, { codexExec: true, claudePrint: true });
    assert.equal(state.meta.storePath, undefined);
    const response = await get("/api/health");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  });
  await t.test("only serves the public asset allowlist", async () => {
    for (const url of ["/server.mjs", "/README.md", "/data/prompts.json", "/data/prompts.json.bak", "/tests/server.test.mjs", "/%2e%2e/server.mjs"]) assert.equal((await get(url)).status, 404, url);
    assert.equal((await get("/vendor/lucide.min.js")).status, 200);
    assert.equal((await get("/%E0%A4%A")).status, 400);
    assert.equal((await get("/", { method: "HEAD" })).status, 200);
    assert.equal((await get("/", { method: "DELETE" })).status, 405);
    assert.equal((await get("/api/health")).status, 200);
  });
  await t.test("serves the current brand icon for browser and favicon requests", async () => {
    const icon = await get("/icon.svg?v=2");
    assert.equal(icon.status, 200);
    assert.match(icon.headers.get("content-type"), /image\/svg\+xml/);
    const artwork = await icon.text();
    assert.match(artwork, /fill="#1769e0"/);
    assert.match(artwork, /d="m7 11 2-2-2-2"/);
    assert.doesNotMatch(artwork, /linearGradient/);
    assert.equal(await (await get("/favicon.ico")).text(), artwork);
    assert.match(await (await get("/")).text(), /href="\.\/icon\.svg\?v=2"/);
  });
  await t.test("rejects cross-origin, DNS-rebinding, and unprotected mutations", async () => {
    assert.equal((await put(state.store, { "Content-Type": "application/json" })).status, 403);
    assert.equal((await put(state.store, mutationHeaders(state, { Origin: "https://untrusted.example" }))).status, 403);
    const rebindingStatus = await new Promise((resolve, reject) => {
      const req = request(`${server.base}/api/state`, { headers: { Host: "untrusted.example:5179" } }, res => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject); req.end();
    });
    assert.equal(rebindingStatus, 403);
    assert.equal((await get("/api/state", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
    assert.equal((await put(state.store, mutationHeaders(state, { "Content-Type": "text/plain" }))).status, 415);
  });
  await t.test("invalid JSON and invalid store shapes do not erase data", async () => {
    assert.equal((await get("/api/state", { method: "PUT", headers: mutationHeaders(state), body: "{" })).status, 400);
    for (const body of [null, {}, [], { prompts: [null] }, { prompts: [{ title: "no body" }] }, { prompts: [{ title: "x", content: "x".repeat(200001) }] }]) assert.equal((await put(body)).status, 422);
    assert.deepEqual((await server.state()).store, state.store);
  });
  await t.test("requires a revision and keeps the original JSON and dated backup", async () => {
    const headers = mutationHeaders(state); delete headers["If-Match"];
    assert.equal((await put(state.store, headers)).status, 428);
    const next = structuredClone(state.store); next.prompts[0].notes = "Changed safely";
    const response = await put(next);
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.notEqual(saved.revision, state.revision);
    assert.equal(response.headers.get("etag"), saved.revision);
    assert.deepEqual(JSON.parse(await readFile(path.join(server.data, "prompts.json"), "utf8")).prompts[0].notes, "First note");
    const backups = await (await get("/api/backups")).json();
    assert.ok(backups.backups.some(backup => backup.reason === "migration"));
    assert.ok(backups.backups.some(backup => backup.reason === "daily"));
    if (process.platform !== "win32") assert.equal((await stat(path.join(server.data, "library.sqlite"))).mode & 0o777, 0o600);
    assert.equal((await put(state.store)).status, 409);
    state = await server.state();
    assert.equal(state.store.prompts[0].notes, "Changed safely");
  });
  await t.test("simultaneous stale writes cannot both win", async () => {
    const first = structuredClone(state.store), second = structuredClone(state.store);
    first.prompts[0].title = "Winner A"; second.prompts[0].title = "Winner B";
    const results = await Promise.all([put(first), put(second)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    state = await server.state();
  });
  await t.test("normalizes tags and duplicate prompt IDs", async () => {
    const next = structuredClone(state.store);
    next.prompts[0].tags = ["#RESEARCH", "research", "work, useful"];
    next.prompts.push({ ...next.prompts[1] });
    assert.equal((await put(next)).status, 200);
    state = await server.state();
    assert.deepEqual(state.store.prompts[0].tags, ["research", "work", "useful"]);
    assert.equal(new Set(state.store.prompts.map(p => p.id)).size, 3);
  });
  await t.test("runs both CLIs through stdin without shell interpretation", async () => {
    for (const [tool, command] of [["codex-exec", "codex"], ["claude-print", "claude"]]) {
      const prompt = "literal 'quote' $(do-not-execute) ; & |";
      const response = await run({ tool, prompt, cwd: server.directory });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.exitCode, 0);
      assert.deepEqual(JSON.parse(result.stdout).prompt, prompt);
      assert.equal(JSON.parse(result.stdout).tool, command);
    }
  });
  await t.test("invalid run inputs fail without launching a CLI", async () => {
    for (const body of [null, {}, { tool: "other", prompt: "hi" }, { tool: "codex-exec", prompt: " " }, { tool: "codex-exec", prompt: "hi", cwd: "/missing-folder-prompt-keeper" }]) assert.equal((await run(body)).status, 422);
  });
  await t.test("bounds CLI output and serializes concurrent execution", async () => {
    const slow = run({ tool: "codex-exec", prompt: "slow" });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await run({ tool: "claude-print", prompt: "second" })).status, 409);
    assert.equal((await slow).status, 200);
    const overflow = await (await run({ tool: "codex-exec", prompt: "overflow" })).json();
    assert.equal(overflow.truncated, true);
    assert.ok(Buffer.byteLength(overflow.stdout) <= 1000000);
  });
  await t.test("oversized requests fail clearly and the service stays healthy", async () => {
    const response = await get("/api/state", { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify({ prompts: [], extra: "x".repeat(8100000) }) });
    assert.equal(response.status, 413);
    assert.equal((await get("/api/health")).status, 200);
  });
  await t.test("corrupt library is reported, never silently replaced", async () => {
    const db = new DatabaseSync(path.join(server.data, "library.sqlite"));
    db.prepare("UPDATE prompts SET payload=? WHERE id=?").run("not valid json", state.store.prompts[0].id); db.close();
    assert.equal((await get("/api/state")).status, 500);
    assert.equal((await put(state.store)).status, 500);
    const check = new DatabaseSync(path.join(server.data, "library.sqlite"));
    assert.equal(check.prepare("SELECT payload FROM prompts WHERE id=?").get(state.store.prompts[0].id).payload, "not valid json"); check.close();
    assert.equal((await get("/api/backups")).status, 200);
  });
});

test("missing local CLIs are represented honestly", async (t) => {
  const server = await startTestServer({ tools: false });
  t.after(() => server.stop());
  const state = await server.state();
  assert.deepEqual(state.meta.tools, { codexExec: false, claudePrint: false });
  const response = await fetch(`${server.base}/api/run`, { method: "POST", headers: mutationHeaders(state), body: JSON.stringify({ tool: "codex-exec", prompt: "hi" }) });
  assert.equal(response.status, 422);
});

test("dates and immutable revision history survive usage, edits, and incomplete clients", async (t) => {
  const server = await startTestServer(); t.after(() => server.stop());
  let state = await server.state();
  const added = state.store.prompts[0].createdAt, edited = state.store.prompts[0].updatedAt;
  const write = async (change) => {
    const store = structuredClone(state.store); change(store.prompts[0]);
    const response = await fetch(`${server.base}/api/state`, { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(store) });
    assert.equal(response.status, 200); state = { ...state, ...await response.json() };
    return state.store.prompts[0];
  };
  await t.test("usage, favorites, and Trash cannot change the editing timestamp", async () => {
    const prompt = await write(p => { p.useCount++; p.lastUsedAt = new Date().toISOString(); p.favorite = false; p.deletedAt = new Date().toISOString(); p.createdAt = "1990-01-01T00:00:00.000Z"; p.updatedAt = new Date().toISOString(); });
    assert.equal(prompt.createdAt, added); assert.equal(prompt.updatedAt, edited); assert.equal(prompt.versions.length, 0);
  });
  await t.test("real edits are timestamped by the server and save the complete prior revision", async () => {
    const prompt = await write(p => { p.content = "A revised prompt"; p.collection = "Work"; p.tags = ["changed"]; p.notes = "New note"; p.updatedAt = "1990-01-01T00:00:00.000Z"; });
    assert.equal(prompt.createdAt, added); assert.ok(Date.parse(prompt.updatedAt) > Date.parse(edited));
    assert.equal(prompt.versions.length, 1); assert.equal(prompt.versions[0].content, "Research {{company}} for [AUDIENCE]. Preserve [company] and [DOC](https://example.com).");
    assert.equal(prompt.versions[0].notes, "First note"); assert.equal(prompt.versions[0].updatedAt, edited);
    assert.equal(prompt.versions[0].collection, "Research"); assert.deepEqual(prompt.versions[0].tags, ["research"]);
  });
  await t.test("existing versions cannot be modified or erased by a stale client", async () => {
    const saved = structuredClone(state.store.prompts[0].versions[0]);
    await write(p => { p.versions[0].content = "Do not replace the original history"; });
    assert.deepEqual(state.store.prompts[0].versions[0], saved);
    await write(p => { p.versions = []; }); assert.deepEqual(state.store.prompts[0].versions[0], saved);
  });
  await t.test("more than 80 versions are retained on save and reload", async () => {
    const prompt = await write(p => {
      p.versions.push(...Array.from({ length: 100 }, (_, index) => ({ ...p.versions[0], id: `history-${index}`, content: `Past version ${index}` })));
    });
    assert.equal(prompt.versions.length, 101);
    const reload = await server.state(); assert.equal(reload.store.prompts[0].versions.length, 101);
    assert.equal(reload.store.prompts[0].createdAt, added);
  });
});

test("desktop access requires the OS account or an enrolled browser and revocation closes live sessions", async t => {
  const app = await startTestServer(); t.after(() => app.stop());
  const request = (route, options = {}) => globalThis.fetch(app.base + route, options);
  for (const route of ["/api/state", "/api/shared/session", "/api/vault", "/api/backups", "/api/mcp-config"]) {
    assert.equal((await request(route)).status, 401);
  }
  const extension = { Origin: "chrome-extension://" + "a".repeat(32), "Sec-Fetch-Site": "cross-site" };
  assert.deepEqual(await (await request("/api/health", { headers: extension })).json(), { status: "ok", mode: "private-desktop" });
  assert.equal((await request("/api/state", { headers: extension })).status, 403);
  const port = new URL(app.base).port, nonce = randomBytes(16).toString("hex");
  const health = await request("/api/health", { headers: { "X-Prompt-Keeper-Challenge": nonce } });
  assert.equal(health.headers.get("X-Prompt-Keeper-Proof"), listenerProof(readControlKey(app.data, port), nonce));
  assert.equal((await health.json()).libraryAvailable, undefined);
  if (process.platform !== "win32") {
    for (const file of [".local-access-" + port + ".key", "library.sqlite", "prompts.json"])
      assert.equal((await stat(path.join(app.data, file))).mode & 0o077, 0);
  }
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const call = data => request("/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const input = { action: "enroll", code: await app.browserCode(), publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const { id, access } = await (await call(input)).json();
  assert.equal((await call(input)).status, 401);
  const browserState = () => request("/api/state", { headers: { "X-Prompt-Keeper-Access": access } });
  assert.equal((await browserState()).status, 200);
  const challenge = await (await call({ action: "challenge", id })).json();
  const signed = { action: "resume", id, nonce: challenge.nonce, signature: sign("sha256", Buffer.from("Prompt Keeper browser v1 " + challenge.nonce), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64") };
  assert.equal((await call(signed)).status, 200);
  assert.equal((await call(signed)).status, 401);
  const unused = await app.browserCode();
  assert.equal((await fetch(app.base + "/api/access/forget", { method: "POST", headers: mutationHeaders(await app.state()), body: "{}" })).status, 200);
  assert.equal((await browserState()).status, 401);
  assert.equal((await call({ action: "challenge", id })).status, 401);
  assert.equal((await call({ ...input, code: unused })).status, 401);
});

test("expired browser handoffs cannot enroll a profile", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "prompt-keeper-code-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"] });
  const access = createLocalAccess(directory, 10000), code = access.issueCode();
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
  t.mock.timers.tick(301000);
  assert.equal(access.enroll(code, key), null);
});
