import { controlToken, readControlKey } from "../local-access.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const appDirectory = fileURLToPath(new URL("../", import.meta.url));
export const fixtures = [
  { id: "one", title: "Company brief", content: "Research {{company}} for [AUDIENCE]. Preserve [company] and [DOC](https://example.com).", collection: "Research", tags: ["research"], notes: "First note", favorite: true, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastUsedAt: "", useCount: 0, versions: [], deletedAt: "" },
  { id: "two", title: "A clear explanation", content: "Explain this clearly. Do not invent facts.", collection: "Writing", tags: ["writing"], notes: "", favorite: false, createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z", lastUsedAt: "", useCount: 0, versions: [], deletedAt: "" },
];

export function callMcp(config, messages) {
  const proc = spawnSync(config.command, config.args, { env: { ...process.env, ...config.env }, encoding: "utf8",
    input: messages.map(([method, params], i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, method, params })).join("\n") + "\n" });
  assert.equal(proc.status, 0, proc.stderr);
  return proc.stdout.trim().split("\n").map(line => JSON.parse(line));
}

const fixtureAccess = new Map();
export function localFetch(url, init = {}) {
  const token = fixtureAccess.get(new URL(url).origin);
  if (!token) return globalThis.fetch(url, init);
  const headers = new Headers(init.headers);
  headers.set("X-Prompt-Keeper-Access", token);
  return globalThis.fetch(url, { ...init, headers, redirect: "error" });
}

export async function startTestServer({ tools = true, freshLibrary = false, sharingUrl, prompts = fixtures, prepareApp } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "prompt-keeper-test-"));
  const data = path.join(directory, "data"), bin = path.join(directory, "bin");
  await mkdir(data); await mkdir(bin);
  if (!freshLibrary) await writeFile(path.join(data, "prompts.json"), JSON.stringify({ version: 2, prompts }));
  if (tools) {
    for (const name of ["codex", "claude"]) {
      const entry = name === "codex" ? "@openai/codex/bin/codex.js" : "@anthropic-ai/claude-code/cli.js";
      const file = process.platform === "win32" ? path.join(bin, "node_modules", entry) : path.join(bin, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, `#!${process.execPath}\nlet input = ""; process.stdin.on("data", c => input += c); process.stdin.on("end", () => { if (input === "overflow") process.stdout.write("x".repeat(2000000)); else setTimeout(() => { process.stdout.write(JSON.stringify({tool:${JSON.stringify(name)},args:process.argv.slice(2),prompt:input})); }, input === "slow" ? 500 : 0); });\n`, { mode: 0o700 });
    }
  }
  const app = prepareApp ? await prepareApp(directory) : appDirectory;
  const child = spawn(process.execPath, [path.join(app, "server.mjs")], {
    env: { ...process.env, ...(sharingUrl ? { PROMPT_KEEPER_SHARING_URL: sharingUrl } : {}), PORT: "0", PROMPT_KEEPER_HOST: "127.0.0.1", PROMPT_KEEPER_DATA_DIR: data, PROMPT_KEEPER_WORKDIR: directory, PATH: bin },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const base = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error("Test server did not start.")); }, 15000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    });
    child.stderr.on("data", chunk => { output += chunk; });
    child.on("exit", (code) => { clearTimeout(timeout); if (code) reject(new Error(`Server stopped: ${output}`)); });
  });
  fixtureAccess.set(base, controlToken(readControlKey(data, new URL(base).port)));
  return {
    base, directory, data,
    async browserCode() {
      return (await (await localFetch(base + "/api/access/code", { method: "POST", headers: { "Content-Type": "application/json" } })).json()).code;
    },
    async browserUrl(origin = base) { return origin + "/#connect=" + await this.browserCode(); },
    async state() { return (await localFetch(`${base}/api/state`)).json(); },
    async stop() {
      fixtureAccess.delete(base);
      child.kill("SIGTERM");
      if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export function mutationHeaders(state, extra = {}) {
  return { "Content-Type": "application/json", "X-Prompt-Keeper-Token": state.meta.sessionToken, "If-Match": state.revision, ...extra };
}
