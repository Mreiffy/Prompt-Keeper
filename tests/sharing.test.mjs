import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { startSharingFixture } from "./sharing-fixture.mjs";
import { startTestServer, mutationHeaders } from "./helpers.mjs";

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
