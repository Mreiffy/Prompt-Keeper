import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { startSharingFixture } from "./sharing-fixture.mjs";
import { startTestServer, localFetch as fetch, mutationHeaders } from "./helpers.mjs";

test("a personal library stays local until explicitly connected and only selected fields are shared", async (t) => {
  const host = await startSharingFixture();
  t.after(() => host.stop());
  const app = await startTestServer({ sharingUrl: host.origin });
  t.after(() => app.stop());
  const state = await app.state();
  const call = (data, headers = mutationHeaders(state)) =>
    fetch(app.base + "/api/shared", { method: "POST", headers, body: JSON.stringify(data) });
  assert.equal((await call({ action: "home" }, { "Content-Type": "application/json" })).status, 403);
  assert.deepEqual(await (await call({ action: "home" })).json(), {
    connected: false,
    connectUrl: host.origin + "/connect"
  });
  assert.equal((await (await fetch(host.origin + "/connect")).text()).includes("Sign in with ChatGPT"), true);
  assert.equal((await call({ action: "pair", code: await host.code("owner", "Ada") })).status, 200);
  const id = randomUUID();
  await call({ action: "createBank", id, name: "Studio" });
  const p = state.store.prompts[0];
  await call({
    action: "savePrompt",
    bank: id,
    id: randomUUID(),
    revision: 0,
    title: p.title,
    content: p.content,
    notes: "private note",
    versions: p.versions
  });
  assert.equal(host.sql.prepare("SELECT count(*) n FROM prompts").get().n, 1);
  assert.ok(!JSON.stringify(host.sql.prepare("SELECT * FROM prompts").get()).includes("private note"));
  assert.deepEqual((await app.state()).store, state.store);
  await call({ action: "disconnect" });
  assert.equal((await (await call({ action: "home" })).json()).connected, false);
  assert.equal(host.sql.prepare("SELECT count(*) n FROM devices").get().n, 0);
});

test("people accept invitations once, share changes, resolve conflicts, and lose access on removal", async (t) => {
  const h = await startSharingFixture();
  t.after(() => h.stop());
  const client = () => {
    const token = randomBytes(32).toString("hex");
    return async (action, data = {}, status = 200) => {
      const r = await fetch(h.origin + "/v1", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify({ action, ...data })
      });
      const result = await r.json();
      assert.equal(r.status, status, JSON.stringify({ action, result }));
      return result;
    };
  };
  const a = client(),
    b = client(),
    outsider = client();
  const code = await h.code("account-a", "Alex");
  await a("pair", { code });
  await b("pair", { code }, 403);
  await b("pair", { code: await h.code("account-b", "Bailey") });
  await outsider("pair", { code: await h.code("account-c", "Cam") });
  const bank = randomUUID(),
    p = randomUUID();
  await a("createBank", { id: bank, name: "Working group" });
  await b("bank", { bank }, 404);
  const friend = await a("invite");
  await b("accept", { code: friend.code });
  await outsider("accept", { code: friend.code }, 404);
  const person = (await a("home")).friends[0];
  assert.equal(person.name, "Bailey");
  await a("invite", { bank, person: person.id });
  const direct = (await b("home")).incoming[0].id;
  await outsider("accept", { invite: direct }, 404);
  await b("accept", { invite: direct });
  await b("invite", { bank }, 403);
  const entry = { bank, id: p, title: "Review", content: "Review {{topic}}", kind: "prompt", revision: 0 };
  await a("savePrompt", entry);
  await a("savePrompt", entry);
  await b("savePrompt", { ...entry, revision: 1, content: "Bailey’s revision" });
  await a("savePrompt", { ...entry, revision: 1, content: "Competing draft" }, 409);
  assert.equal((await a("prompt", { bank, id: p })).content, "Bailey’s revision");
  await a("setRole", { bank, person: person.id, role: "viewer" });
  assert.equal((await b("bank", { bank })).bank.role, "viewer");
  assert.equal((await b("prompt", { bank, id: p })).content, "Bailey’s revision");
  await b("savePrompt", { ...entry, revision: 2 }, 403);
  await b("savePrompt", { ...entry, id: randomUUID() }, 403);
  await b("removePrompt", { bank, id: p, revision: 2 }, 403);
  await b("setRole", { bank, person: person.id, role: "editor" }, 403);
  await a("setRole", { bank, person: person.id, role: "editor" });
  assert.equal((await b("home")).banks[0].role, "editor");
  await a("removeMember", { bank, person: person.id });
  const readOnly = await a("invite", { bank, role: "viewer" });
  await b("accept", { code: readOnly.code });
  assert.equal((await b("home")).banks[0].role, "viewer");
  await b("savePrompt", { ...entry, revision: 2 }, 403);
  await a("removeMember", { bank, person: person.id });
  await b("prompt", { bank, id: p }, 404);
  await b("savePrompt", { ...entry, revision: 2 }, 404);
  const canceled = await a("invite", { bank });
  await a("dismiss", { invite: (await a("home")).outgoing[0].id });
  await b("accept", { code: canceled.code }, 404);
  const expired = await a("invite", { bank });
  h.sql.prepare("UPDATE invites SET expires=0").run();
  await b("accept", { code: expired.code }, 404);
  const join = await a("invite", { bank });
  const race = await Promise.all(
    [b, outsider].map(async (call) => {
      try {
        return await call("accept", { code: join.code });
      } catch (e) {
        assert.match(e.message, /already used/);
        return null;
      }
    })
  );
  assert.equal(race.filter(Boolean).length, 1);
  const a2 = client();
  await a2("pair", { code: await h.code("account-a", "Alex") });
  assert.equal((await a2("home")).banks[0].id, bank);
  await a2("deleteBank", { bank });
  assert.equal(h.sql.prepare("SELECT count(*) n FROM prompts").get().n, 0);
});

test("pausing a bank, shutting off the service and revoking devices take effect on existing sessions", async (t) => {
  const h = await startSharingFixture();
  t.after(() => h.stop());
  const token = () => randomBytes(32).toString("hex");
  const owner = token(),
    member = token(),
    second = token();
  async function call(key, action, data = {}, expected = 200) {
    const res = await fetch(h.origin + "/v1", {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify({ action, ...data })
    });
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify({ action, body }));
    return body;
  }
  await call(owner, "pair", { code: await h.code("owner") });
  await call(member, "pair", { code: await h.code("member") });
  const bank = randomUUID(),
    id = randomUUID();
  await call(owner, "createBank", { id: bank, name: "Research" });
  await call(member, "accept", { code: (await call(owner, "invite", { bank })).code });
  await call(owner, "savePrompt", {
    bank,
    id,
    title: "Members only",
    content: "A shared draft",
    revision: 0
  });
  const pending = (await call(owner, "invite", { bank })).code;
  await call(member, "setPaused", { bank, paused: true }, 403);
  await call(owner, "setPaused", { bank, paused: true });
  await call(member, "prompt", { bank, id }, 423);
  await call(member, "savePrompt", { bank, id, title: "Edit", content: "Edit", revision: 1 }, 423);
  await call(owner, "invite", { bank }, 423);
  assert.equal((await call(member, "home")).banks[0].paused, 1);
  assert.equal((await call(owner, "prompt", { bank, id })).content, "A shared draft");
  await call(owner, "setPaused", { bank, paused: false });
  assert.equal((await call(member, "prompt", { bank, id })).revision, 1);
  await call(member, "accept", { code: pending }, 404);
  delete h.env.SHARING_ENABLED;
  assert.equal((await call(owner, "home", {}, 503)).code, "sharing_paused");
  await call(member, "prompt", { bank, id }, 503);
  await call(owner, "deleteBank", { bank }, 503);
  assert.match(await (await fetch(h.origin + "/connect")).text(), /Sharing is turned off/);
  assert.equal((await (await fetch(h.origin + "/health")).json()).enabled, false);
  h.env.SHARING_ENABLED = "1";
  await call(second, "pair", { code: await h.code("owner") });
  const unused = await h.code("owner");
  const form = await fetch(h.origin + "/connect", {
    method: "POST",
    headers: { origin: h.origin, "oai-authenticated-user-id": "owner" },
    body: new URLSearchParams({ action: "disconnect-all" })
  });
  assert.match(await form.text(), /Computers disconnected/);
  await call(owner, "home", {}, 401);
  await call(second, "home", {}, 401);
  await call(token(), "pair", { code: unused }, 403);
  assert.equal((await call(member, "prompt", { bank, id })).title, "Members only");
});

test("offline disconnect removes local access and retries a revocation-only receipt while sharing is paused", async t => {
  const service = await startSharingFixture();
  const app = await startTestServer({ sharingUrl: service.origin });
  t.after(async () => { await app.stop(); await service.stop(); });
  const state = await app.state();
  const rpc = async body => (await fetch(app.base + "/api/shared", { method: "POST", headers: mutationHeaders(state), body: JSON.stringify(body) })).json();
  assert.equal((await rpc({ action: "pair", code: await service.code("offline-owner") })).connected, true);
  const observer = new DatabaseSync(path.join(app.data, "shared-device.sqlite"), { readOnly: true });
  try {
    const token = observer.prepare("SELECT token FROM devices").get().token;
    service.setOnline(false);
    const disconnected = await rpc({ action: "disconnect" });
    assert.equal(disconnected.connected, false);
    assert.equal(disconnected.revocationPending, true);
    assert.equal(observer.prepare("SELECT count(*) n FROM devices").get().n, 0);
    const receipt = observer.prepare("SELECT handle FROM pending_revocations").get().handle;
    assert.notEqual(receipt, token);
    assert.equal(service.sql.prepare("SELECT count(*) n FROM devices").get().n, 1);
    service.setOnline(true);
    const session = value => globalThis.fetch(service.origin + "/v1", { method: "POST", headers: { Authorization: "Bearer " + value }, body: '{"action":"home"}' });
    assert.equal((await session(receipt)).status, 401);
    service.env.SHARING_ENABLED = "0";
    assert.equal((await rpc({ action: "home" })).revocationPending, undefined);
    assert.equal(observer.prepare("SELECT count(*) n FROM pending_revocations").get().n, 0);
    service.env.SHARING_ENABLED = "1";
    assert.equal((await session(token)).status, 401);
  } finally { observer.close(); }
});
