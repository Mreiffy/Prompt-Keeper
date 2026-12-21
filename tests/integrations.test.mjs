import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { checkForUpdate, installedRelease } from "../release.mjs";
import { appDirectory, callMcp, fixtures, mutationHeaders, localFetch as fetch, startTestServer } from "./helpers.mjs";

test("the desktop bundle, extension and lockfile agree with the installed version", async () => {
  const { version, build } = installedRelease;
  const read = file => readFile(path.join(appDirectory, file), "utf8");
  const lock = JSON.parse(await read("package-lock.json"));
  const plist = await read("desktop/Info.plist");
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.equal(JSON.parse(await read("extension/manifest.json")).version, version);
  assert.equal(plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1], version);
  assert.equal(plist.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/)?.[1], String(build));
});

test("update checks compare stable GitHub versions numerically and handle unavailable releases", async () => {
  const [major, minor] = installedRelease.version.split(".").map(Number);
  const check = (tag_name, extra = {}) => checkForUpdate(async url => {
    assert.equal(url, "https://api.github.com/repos/Mreiffy/Prompt-Keeper/releases/latest");
    return Response.json({ tag_name, ...extra });
  });
  const newer = [major, minor + 10, 0].join(".");
  assert.deepEqual(await check("v" + newer), { latest: newer, available: true });
  assert.deepEqual(await check("v" + installedRelease.version), { latest: installedRelease.version, available: false });
  assert.equal((await check("v0.0.1")).available, false);
  await assert.rejects(check("v" + newer, { prerelease: true }), /stable release/);
  await assert.rejects(check("invalid"), /stable release/);
  await assert.rejects(checkForUpdate(async () => new Response(null, { status: 404 })), /unavailable/);
});

test("the copied MCP configuration runs read-only prompt discovery, rendering, and tools", async t => {
  const server = await startTestServer();
  t.after(() => server.stop());
  const state = await server.state();
  state.store.prompts[0].color = "purple";
  state.store.prompts[1].deletedAt = new Date().toISOString();
  const command = "  printf '%s' '[A-Z]' '{{.Names}}'\n";
  state.store.prompts.push({ id: "three", title: "Print literally", collection: "Terminal commands", content: command });
  const save = await fetch(server.base + "/api/state", { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(state.store) });
  assert.equal(save.status, 200);
  const saved = await server.state();
  const moved = { ...saved.store.prompts.find(p => p.id === "three"), collection: "Maintenance" };
  const change = await fetch(server.base + "/api/state", {method:"PUT", headers:mutationHeaders(saved), body:JSON.stringify({changes:[moved]})});
  assert.equal(change.status, 200);
  assert.equal((await server.state()).store.prompts.find(p => p.id === "three").kind, "command");
  const config = (await (await fetch(server.base + "/api/mcp-config")).json()).mcpServers["prompt-keeper"];
  assert.deepEqual(config.args, [path.join(appDirectory, "mcp.mjs")]);
  const call = messages => callMcp(config, messages);
  const [init, listed, searched] = call([["initialize", {protocolVersion:"2025-06-18"}],["prompts/list", {}],["tools/call", {name:"search_prompts", arguments:{query:"company"}}]]);
  assert.equal(init.result.protocolVersion,"2025-06-18");
  assert.equal(listed.result.prompts.length,1);
  assert.doesNotMatch(JSON.stringify([listed.result, searched.result]), /purple|\bcolor\b/i);
  const setAccess = async (mode, ids = []) => {
    const result = await fetch(server.base + "/api/agent-access", { method:"PUT", headers:mutationHeaders(saved), body:JSON.stringify({mode,ids}) });
    assert.equal(result.status, 200);
  };
  await setAccess("off");
  const [off, blocked] = call([["prompts/list",{}],["tools/call",{name:"get_prompt",arguments:{id:"one"}}]]);
  assert.deepEqual(off.result.prompts, []);
  assert.equal(blocked.result.isError, true);
  await setAccess("selected", ["three","two"]);
  const [chosen, hidden] = call([["prompts/list",{}],["tools/call",{name:"search_prompts",arguments:{query:"company"}}]]);
  assert.equal(chosen.result.prompts.length, 1);
  assert.equal(JSON.parse(hidden.result.content[0].text).total, 0);
  const prompt = listed.result.prompts.find(p => p.title === "Company brief");
  assert.deepEqual(prompt.arguments.map(a => a.name),["company","audience"]);
  const snippet = chosen.result.prompts.find(p => p.title === "Print literally");
  assert.deepEqual(snippet.arguments, []);
  const [literal] = call([["prompts/get", { name: snippet.name, arguments: { "a-z": "keep literal" } }]]);
  assert.equal(literal.result.messages[0].content.text, command);
  assert.equal(JSON.parse(searched.result.content[0].text).matches[0].id,"one");
  await setAccess("regular");
  const values = { company:"Acme", audience:"readers" };
  const [templated, filled, trashed] = call([["prompts/get",{name:prompt.name,arguments:values}],["tools/call",{name:"get_prompt",arguments:{id:"one",values}}],["tools/call",{name:"get_prompt",arguments:{id:"two"}}]]);
  assert.match(templated.result.messages[0].content.text,/Research Acme for readers/);
  assert.equal(filled.result.content[0].text, templated.result.messages[0].content.text);
  assert.doesNotMatch(JSON.stringify([filled.result, templated.result]), /purple|\bcolor\b/i);
  assert.equal(trashed.result.isError, true);
  assert.ok(!JSON.stringify([listed,searched,templated,filled]).includes("First note"));

  const changes = Array.from({ length: 51 }, (_, i) => ({ id: "page-" + i, title: "Zebra " + String(i).padStart(2, "0"), content: "Page {{number}}" }));
  const added = await fetch(server.base + "/api/state", { method: "PUT", headers: mutationHeaders(await server.state()), body: JSON.stringify({ changes }) });
  assert.equal(added.status, 200);
  const [first, last] = call([["prompts/list", {}], ["prompts/list", { cursor: "50" }]]);
  assert.equal(first.result.prompts.length, 50);
  assert.equal(first.result.nextCursor, "50");
  assert.deepEqual(last.result.prompts.map(p => p.title), ["Zebra 49", "Zebra 50"]);
  assert.equal(last.result.nextCursor, undefined);
  assert.deepEqual(last.result.prompts[1].arguments, [{ name: "number", required: true }]);
  const letter = { id:"letter", title:"Write a letter", shortcut:"/letter", content:"Dear {{name=Sam}}, use a {{tone=warm|formal}} tone." };
  const write = await fetch(server.base + "/api/state", { method:"PUT", headers:mutationHeaders(await server.state()), body: JSON.stringify({ changes:[letter] }) });
  assert.equal(write.status, 200);
  const [discovered, alias, byId] = call([
    ["tools/call",{name:"search_prompts",arguments:{query:"/letter"}}],
    ["prompts/get",{name:"letter"}],
    ["tools/call",{name:"get_prompt",arguments:{id:"/letter",values:{tone:"formal"}}}]
  ]);
  assert.equal(JSON.parse(discovered.result.content[0].text).matches[0].shortcut, "/letter");
  assert.equal(alias.result.messages[0].content.text,"Dear Sam, use a warm tone.");
  assert.equal(byId.result.content[0].text,"Dear Sam, use a formal tone.");
});

test("encrypted vault writes are revision-checked independently of library state", async t => {
  const server = await startTestServer();
  t.after(() => server.stop());
  const route = server.base + "/api/vault";
  const initial = await (await fetch(route)).json(), state = await server.state();
  assert.equal(initial.vault, null);
  const box = length => ({ iv: Buffer.alloc(12).toString("base64"), ciphertext: Buffer.alloc(length).toString("base64") });
  const vault = { version: 1, id: crypto.randomUUID(), method: "pin", salt: Buffer.alloc(16).toString("base64"), wrappedKey: box(48), contents: box(18) };
  const put = (value, revision) => fetch(route, { method: "PUT", headers: mutationHeaders(state, { "If-Match": revision }), body: JSON.stringify(value) });
  assert.equal((await put({ ...vault, notes: "plaintext" }, initial.revision)).status, 422);
  const created = await put(vault, initial.revision);
  assert.equal(created.status, 200);
  const firstRevision = (await created.json()).revision;
  const competing = await Promise.all([put(vault, firstRevision), put(vault, firstRevision)]);
  assert.deepEqual(competing.map(r => r.status).sort(), [200,409]);
  assert.equal((await put(vault, initial.revision)).status, 409);
  assert.equal((await fetch(server.base + "/data/private.sqlite")).status, 404);
  assert.equal((await server.state()).revision, state.revision);
});

test("legacy aliases stay addressable by ID and never select an arbitrary MCP prompt", async t => {
  const server = await startTestServer({prompts: fixtures.map(p=>({...p,shortcut:"/brief"}))});
  t.after(()=>server.stop());
  const state = await server.state();
  const config = (await (await fetch(server.base + "/api/mcp-config")).json()).mcpServers["prompt-keeper"];
  const [list, byName, bySlash, tool, byId] = callMcp(config, [
    ["prompts/list",{}], ["prompts/get",{name:"brief"}], ["prompts/get",{name:"/brief"}],
    ["tools/call",{name:"get_prompt", arguments:{id:"/brief"}}], ["tools/call",{name:"get_prompt", arguments:{id:"two"}}]
  ]);
  const names = list.result.prompts.map(p=>p.name);
  assert.equal(new Set(names).size,2); assert.ok(!names.includes("brief"));
  for (const result of [byName,bySlash]) assert.match(result.error.message,/Multiple prompts/);
  assert.equal(tool.result.isError,true);
  assert.equal(byId.result.content[0].text,fixtures[1].content);
  const repair = await fetch(server.base + "/api/state", {method:"PUT",headers:mutationHeaders(state),
    body: JSON.stringify({changes:[{...state.store.prompts[0],shortcut:"/company"}]})});
  assert.equal(repair.status,200);
  assert.equal(callMcp(config,[["prompts/get",{name:"brief"}]])[0].result.messages[0].content.text,fixtures[1].content);
});
