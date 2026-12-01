import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { appDirectory, mutationHeaders, startTestServer } from "./helpers.mjs";

test("the copied MCP configuration runs read-only prompt discovery, rendering, and tools", async t => {
  const server = await startTestServer();
  t.after(() => server.stop());
  const state = await server.state();
  state.store.prompts[1].deletedAt = new Date().toISOString();
  const save = await fetch(server.base + "/api/state", { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(state.store) });
  assert.equal(save.status, 200);
  const config = (await (await fetch(server.base + "/api/mcp-config")).json()).mcpServers["prompt-keeper"];
  assert.deepEqual(config.args, [path.join(appDirectory, "mcp.mjs")]);
  const call = messages => {
    const proc = spawnSync(config.command, config.args, { env: { ...process.env, ...config.env }, encoding: "utf8",
      input: messages.map(([method, params], i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, method, params })).join("\n") + "\n" });
    assert.equal(proc.status, 0, proc.stderr);
    return proc.stdout.trim().split("\n").map(line => JSON.parse(line));
  };
  const [init, listed, searched] = call([["initialize", {protocolVersion:"2025-06-18"}],["prompts/list", {}],["tools/call", {name:"search_prompts", arguments:{query:"company"}}]]);
  assert.equal(init.result.protocolVersion,"2025-06-18");
  assert.equal(listed.result.prompts.length,1); const prompt = listed.result.prompts[0];
  assert.deepEqual(prompt.arguments.map(a => a.name),["company","audience"]);
  assert.equal(JSON.parse(searched.result.content[0].text).matches[0].id,"one");
  const values = { company:"Acme", audience:"readers" };
  const [templated, filled, trashed] = call([["prompts/get",{name:prompt.name,arguments:values}],["tools/call",{name:"get_prompt",arguments:{id:"one",values}}],["tools/call",{name:"get_prompt",arguments:{id:"two"}}]]);
  assert.match(templated.result.messages[0].content.text,/Research Acme for readers/);
  assert.equal(filled.result.content[0].text, templated.result.messages[0].content.text);
  assert.equal(trashed.result.isError, true);
  assert.ok(!JSON.stringify([listed,searched,templated,filled]).includes("First note"));
});
