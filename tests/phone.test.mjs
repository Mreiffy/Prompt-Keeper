import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readControlKey, stopPhoneToken } from "../local-access.mjs";
import { privateEndpoint } from "../phone-network.mjs";
import { createPhoneBridge } from "../phone.mjs";
import { fixtures, localFetch, mutationHeaders } from "./helpers.mjs";
import { origin, startPhoneServer } from "./phone-fixture.mjs";

const start = { action: "start", mode: "selected", ids: ["one"], edit: false };
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const enroll = code => ({ action: "enroll", code, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") });
const auth = access => ({ "x-prompt-keeper-access": access });
const prompts = [
  { ...fixtures[0], color: "blue", shortcut: "/brief", versions: [{ ...fixtures[0], content: "old revision" }] },
  fixtures[1],
  { ...fixtures[1], id: "command", kind: "command", content: "desktop command" },
  { ...fixtures[1], id: "legacy", collection: "Terminal commands", content: "legacy command" },
  { ...fixtures[1], id: "trash", deletedAt: "2026-01-06T00:00:00.000Z" },
];
async function setup(t) {
  const app = await startPhoneServer({ prompts });
  t.after(() => app.stop());
  return app;
}

test("private HTTPS requires an account, a matching certificate name and an unused Serve port", () => {
  const name = "mac.demo.ts.net";
  const status = { BackendState: "Running", Self: { DNSName: name + ".", UserID: 7 },
    CertDomains: [name], User: { 7: { LoginName: "user@example.org" } } };
  const check = (change, config) => privateEndpoint({ ...status, ...change }, config);
  assert.equal(check({ BackendState: "Stopped" }).problem, "offline");
  assert.equal(check({ User: {} }).problem, "account");
  assert.equal(check({ Self: { ...status.Self, Tags: ["tag:dev"] } }).problem, "account");
  assert.equal(check({ CertDomains: ["other.demo.ts.net"] }).problem, "https");
  assert.equal(check({ Self: { ...status.Self, DNSName: "wrong.example.org" } }).problem, "https");
  assert.deepEqual(check({}, null), { host: name + ":8443", port: 8443, login: "user@example.org" });
  assert.equal(check({}, { AllowFunnel: { [name + ":8443"]: true } }).port, 9443);
  assert.equal(check({}, { TCP: { 8443: {} }, Foreground: { other: { Web: { [name + ":9443"]: {} } } } }).problem, "busy");
});

test("only an authorized desktop session can grant a valid selection, native Quit can only stop it", async t => {
  const app = await setup(t);
  const url = app.base + "/api/phone";
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await localFetch(url, { method: "POST", body: "{}" })).status, 403);
  assert.deepEqual(await app.control(), { state: "off" });
  for (const ids of [[], ["missing"], ["one", "legacy"], ["command"], ["trash"]])
    assert.equal((await app.control({ ...start, ids })).problem, "selection");
  for (const days of [0, "7", 30, null]) assert.equal((await app.control({ ...start, days })).problem, "selection");
  const pairing = await app.control(start);
  assert.equal(pairing.state, "pairing");
  assert.equal(pairing.days, 1);
  const stop = stopPhoneToken(readControlKey(app.data, new URL(app.base).port));
  assert.equal((await fetch(url, { headers: auth(stop) })).status, 401);
  assert.equal((await fetch(url + "/stop", { method: "POST" })).status, 401);
  assert.equal((await app.control()).state, "pairing");
  const res = await fetch(url + "/stop", { method: "POST", headers: { "X-Prompt-Keeper-Stop-Phone": stop } });
  assert.deepEqual(await res.json(), { state: "off" });
  assert.equal((await app.state()).store.prompts.length, prompts.length);
  await assert.rejects(app.phone("/"));
});

test("phone endpoint is isolated from other users, Funnel, other origins and desktop routes", async t => {
  const app = await setup(t);
  const pairing = await app.control(start);
  assert.equal(pairing.origin, origin);
  assert.match(pairing.secret, /^[0-9a-f]{64}$/);
  assert.match(pairing.pin, /^\d{8}$/);
  const view = await app.control();
  assert.equal("pin" in view || "secret" in view, false);
  const page = await app.phone("/");
  assert.equal(page.status, 200);
  assert.equal(page.headers["cache-control"], "no-store");
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'none'/);
  for (const h of [{ host: "unexpected" }, { "x-forwarded-host": "" }, { "x-forwarded-proto": "http" },
    { "tailscale-user-login": "" }, { "tailscale-user-login": "peer@example.org" }, { "tailscale-funnel-request": "1" },
    { origin: "" }, { origin: "https://other.test" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await app.phone("/api/access", enroll(pairing.pin), h)).status, 403);
  }
  assert.equal((await app.phone("/api/access", {}, { "content-type": "text/plain" })).status, 415);
  assert.equal((await app.phone("/api/access", "x".repeat(2049))).status, 413);
  assert.equal((await app.phone("/api/access", "{")).status, 400);
  assert.equal((await app.phone("/api/library", {})).status, 401);
  const { access } = (await app.phone("/api/access", enroll(pairing.secret))).json();
  assert.equal((await fetch(app.base + "/api/state", { headers: auth(access) })).status, 401);
  for (const path of ["/app.js", "/server.mjs", "/api/state", "/api/phone", "/api/run", "/api/access/code",
    "/api/vault", "/api/shared", "/api/backups", "/api/library"]) assert.equal((await app.phone(path)).status, 404);
  for (const path of ["/api/state", "/api/run", "/api/phone", "/api/shared", "/api/vault", "/api/access/code"])
    assert.equal((await app.phone(path, {}, auth(access))).status, 404);
});

test("credentials are single use, signed challenges cannot be replayed, replace and stop revoke", async t => {
  const app = await setup(t);
  const pairing = await app.control(start);
  const { access, id } = (await app.phone("/api/access", enroll(pairing.pin))).json();
  assert.equal((await app.phone("/api/access", enroll(pairing.secret))).status, 401);
  const challenge = { action: "challenge", id };
  const { nonce } = (await app.phone("/api/access", challenge)).json();
  const signature = sign("sha256", Buffer.from("Prompt Keeper browser v1 " + nonce),
    { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
  const resume = { action: "resume", id, nonce, signature };
  assert.deepEqual((await app.phone("/api/access", resume)).json(), { access });
  assert.equal((await app.phone("/api/access", resume)).status, 401);
  const fresh = await app.control({ action: "replace", session: pairing.session });
  assert.notEqual(fresh.session, pairing.session);
  assert.equal((await app.phone("/api/access", challenge)).status, 401);
  assert.equal((await app.phone("/api/library", {}, auth(access))).status, 401);
  assert.equal((await app.control({ action: "replace", session: pairing.session })).problem, "changed");
  for (let i = 0; i < 5; i++) assert.equal((await app.phone("/api/access", enroll("incorrect"))).status, 401);
  assert.equal((await app.control()).state, "off");
  await assert.rejects(app.phone("/"));
});

test("selected prompts expose only allowed fields and read-only access cannot write", async t => {
  const app = await setup(t);
  const pairing = await app.control(start);
  const headers = auth((await app.phone("/api/access", enroll(pairing.pin))).json().access);
  const library = (await app.phone("/api/library", {}, headers)).json();
  assert.equal(library.edit, false);
  assert.deepEqual(library.prompts.map(p => p.id), ["one"]);
  assert.deepEqual(Object.keys(library.prompts[0]).sort(), ["collection", "color", "excerpt", "favorite", "id", "title"]);
  const item = (await app.phone("/api/prompt", { id: "one" }, headers)).json();
  assert.deepEqual(Object.keys(item).sort(), ["collection", "color", "content", "favorite", "id", "title", "version"]);
  assert.equal(item.color, "blue");
  assert.equal((await app.phone("/api/save", item, headers)).status, 403);
  for (const id of ["two", "legacy", "trash", "command", "missing"])
    assert.equal((await app.phone("/api/prompt", { id }, headers)).status, 404);
  const req = { revision: library.revision };
  assert.deepEqual((await app.phone("/api/library", req, headers)).json(), { unchanged: true });
  await app.control({ action: "update", session: pairing.session, mode: "regular", edit: true });
  const updated = (await app.phone("/api/library", req, headers)).json();
  assert.equal(updated.edit, true);
  assert.deepEqual(updated.prompts.map(p => p.id), ["one", "two"]);
  for (const id of ["command", "legacy", "trash"])
    assert.equal((await app.phone("/api/save", { ...item, id }, headers)).status, 404);
});

test("phone saves preserve desktop metadata and history, reject conflicts and retry creates once", async t => {
  const app = await setup(t);
  const pairing = await app.control({ ...start, edit: true });
  const headers = auth((await app.phone("/api/access", enroll(pairing.pin))).json().access);
  const save = data => app.phone("/api/save", data, headers);
  const item = (await app.phone("/api/prompt", { id: "one" }, headers)).json();
  assert.equal((await save({ ...item, color: "invalid" })).status, 422);
  assert.equal((await save({ ...item, content: " " })).status, 422);
  assert.equal((await save({ ...item, id: "two" })).status, 404);
  const next = { ...item, content: "Phone revision", color: "pink", favorite: false };
  const updated = await save({ ...next, kind: "command", notes: "no", shortcut: "/new", collection: "Terminal commands" });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.json(), { ...next, version: updated.json().version });
  const state = await app.state();
  const current = state.store.prompts.find(p => p.id === "one");
  assert.equal(current.notes, fixtures[0].notes);
  assert.equal(current.shortcut, "/brief");
  assert.equal(current.versions[0].content, item.content);
  assert.equal(current.versions[1].content, "old revision");
  const res = await localFetch(app.base + "/api/state", { method: "PUT", headers: mutationHeaders(state),
    body: JSON.stringify({ changes: [{ ...current, content: "Edited on desktop" }] }) });
  assert.equal(res.status, 200);
  assert.equal((await save(updated.json())).status, 409);
  const copy = { ...item, id: null, requestId: randomUUID() };
  const created = (await save(copy)).json();
  assert.equal(created.collection, "General");
  assert.deepEqual((await save(copy)).json(), created);
  assert.equal((await save({ ...copy, title: "Different" })).status, 409);
  assert.deepEqual((await app.phone("/api/library", {}, headers)).json().prompts.map(p => p.id), ["one", created.id]);
  const latest = await app.state();
  assert.equal(latest.store.prompts.length, prompts.length + 1);
  assert.equal(latest.store.prompts.find(p => p.id === "one").content, "Edited on desktop");
  await app.control({ ...start, action: "update", session: (await app.control()).session });
  assert.equal((await save(copy)).status, 403);
  assert.equal((await app.phone("/api/prompt", { id: created.id }, headers)).status, 404);
  assert.equal((await app.phone("/api/disconnect", {}, headers)).status, 200);
  assert.equal((await app.control()).state, "off");
});

test("expiry also applies after sleep, and closing the foreground proxy revokes access", async t => {
  let clock = 0, onExit, signal, pin;
  const endpoint = { login: "me" };
  const bridge = createPhoneBridge({
    library: { index: () => prompts }, securityHeaders: {},
    readBody: async () => JSON.stringify(enroll(pin)),
    inspect: async () => endpoint,
    publish: async (_, port, controller, exit) => {
      endpoint.host = "127.0.0.1:" + port;
      signal = controller;
      onExit = exit;
    },
    now: () => clock,
  });
  t.after(() => bridge.stop());
  const first = await bridge.control(start);
  assert.equal(first.until, 5 * 60_000);
  clock = first.until;
  assert.equal(bridge.status().state, "off");
  assert.ok(signal.aborted);
  await bridge.control(start);
  onExit();
  assert.equal(bridge.status().state, "off");
  assert.ok(signal.aborted);
  const next = await bridge.control(start);
  assert.equal(next.state, "pairing");
  const old = onExit;
  await bridge.control({ action: "stop" });
  pin = (await bridge.control(start)).pin;
  old();
  assert.equal(bridge.status().state, "pairing");
  async function join() {
    const host = endpoint.host;
    const res = await fetch("http://" + host + "/api/access", { method: "POST",
      headers: { "x-forwarded-host": host, "x-forwarded-proto": "https", "tailscale-user-login": "me",
        origin: "https://" + host, "content-type": "application/json" } });
    assert.equal(res.status, 200);
    await res.json();
  }
  await join();
  assert.equal(bridge.status().state, "paired");
  assert.equal(bridge.status().until, clock + 24 * 60 * 60_000);
  clock += 24 * 60 * 60_000;
  assert.equal(bridge.status().state, "off");
  assert.ok(signal.aborted);
  const extended = await bridge.control({ ...start, days: 7 });
  assert.equal(extended.until, clock + 5 * 60_000);
  pin = extended.pin;
  await join();
  const end = clock + 7 * 24 * 60 * 60_000;
  assert.equal(bridge.status().until, end);
  clock = end - 1;
  assert.equal(bridge.status().state, "paired");
  clock = end;
  assert.equal(bridge.status().state, "off");
  assert.ok(signal.aborted);
});

test("offline copies require a separate grant, a current selection and live pairing", async t => {
  const app = await setup(t);
  assert.equal((await app.control({ ...start, offline: "true" })).problem, "selection");
  const pairing = await app.control(start);
  assert.equal(pairing.offline, false);
  const headers = auth((await app.phone("/api/access", enroll(pairing.pin))).json().access);
  const list = async () => (await app.phone("/api/library", {}, headers)).json();
  const snapshot = (revision, more) => app.phone("/api/offline", { revision, ...more }, headers);
  const original = await list();
  assert.equal(original.offlineGrant, null);
  assert.equal((await app.phone("/api/offline")).status, 404);
  assert.equal((await app.phone("/api/offline", {})).status, 401);
  assert.equal((await snapshot(original.revision)).status, 403);
  assert.equal((await localFetch(app.base + "/api/offline")).status, 404);
  const set = async offline => app.control({ ...start, action: "update", session: (await app.control()).session, offline });
  await set(true);
  const allowed = await list();
  assert.ok(allowed.offlineGrant);
  assert.equal((await snapshot(original.revision)).status, 409);
  assert.equal((await snapshot()).status, 409);
  const res = await snapshot(allowed.revision, { ids: ["two", "trash", "command", "legacy"], edit: true });
  assert.equal(res.status, 200);
  assert.equal(res.headers["cache-control"], "no-store");
  const copy = res.json();
  assert.deepEqual(Object.keys(copy).sort(), ["offlineGrant", "prompts", "release", "revision", "until"]);
  assert.equal(copy.until, allowed.until);
  assert.equal(copy.offlineGrant, allowed.offlineGrant);
  assert.deepEqual(copy.prompts, [(await app.phone("/api/prompt", { id: "one" }, headers)).json()]);
  assert.deepEqual(Object.keys(copy.prompts[0]).sort(), ["collection", "color", "content", "favorite", "id", "title", "version"]);
  assert.equal((await app.phone("/api/save", copy.prompts[0], headers)).status, 403);
  await set(false);
  assert.equal((await snapshot(allowed.revision)).status, 403);
  await set(true);
  assert.notEqual((await list()).offlineGrant, allowed.offlineGrant);
  await app.control({ action: "update", session: (await app.control()).session, offline: true, edit: true, mode: "regular" });
  const all = (await snapshot((await list()).revision)).json();
  assert.deepEqual(all.prompts.map(item => item.id), ["one", "two"]);
  await app.control({ action: "replace", session: (await app.control()).session });
  assert.equal((await snapshot(all.revision)).status, 401);
});

test("the offline shell contains only the packaged phone UI, with no desktop, pairing or API data", async t => {
  const app = await setup(t);
  const pairing = await app.control({ ...start, offline: true });
  const response = await app.phone("/phone-worker.js");
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "text/javascript");
  assert.equal(response.headers["cache-control"], "no-store");
  const body = response.body.toString();
  const assets = JSON.parse(body.match(/ASSETS = (\[.*\]);/)[1]);
  assert.deepEqual(assets.sort(), ["/", "/phone.js", "/phone.css", "/styles.css", "/phone-icon.png", "/icon.svg",
    "/browser-access.js", "/phone-offline.js", "/phone-copy.js", "/appearance.js", "/prompt-colors.js", "/encryption.js",
    "/manifest.webmanifest", "/template.js", "/vendor/lucide.min.js"].sort());
  for (const url of assets) {
    const res = await app.phone(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers["x-prompt-keeper-asset"], "phone", url);
    assert.ok(!res.body.includes(pairing.secret));
    assert.ok(!res.body.includes(prompts[0].content));
  }
  assert.equal((await app.phone("/phone-worker.js", null, { "tailscale-user-login": "" })).status, 403);
  assert.equal((await app.phone("/api/library", {})).headers["x-prompt-keeper-asset"], undefined);
  assert.equal((await fetch(app.base + "/phone-worker.js")).status, 404);
});

test("an oversized selection is rejected as a whole and can be narrowed without re-pairing", async t => {
  const content = "x".repeat(200_000);
  const rows = Array.from({ length: 40 }, (_, i) => ({ ...fixtures[1], content, id: "p" + i, title: "Prompt " + i }));
  const app = await startPhoneServer({ prompts: rows });
  t.after(() => app.stop());
  const pairing = await app.control({ action: "start", mode: "regular", offline: true, edit: false });
  const headers = auth((await app.phone("/api/access", enroll(pairing.pin))).json().access);
  async function download() {
    const { revision } = (await app.phone("/api/library", {}, headers)).json();
    return app.phone("/api/offline", { revision }, headers);
  }
  const large = await download();
  assert.equal(large.status, 413);
  assert.deepEqual(large.json(), {});
  await app.control({ action: "update", session: (await app.control()).session,
    mode: "selected", ids: ["p1"], offline: true, edit: false });
  const smaller = await download();
  assert.equal(smaller.status, 200);
  assert.deepEqual(smaller.json().prompts.map(p => p.id), ["p1"]);
});
