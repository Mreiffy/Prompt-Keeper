import { createHash } from "node:crypto";
import { installedRelease } from "./release.mjs";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { itemText, itemVariables } from "./template.js";

const directory = process.env.PROMPT_KEEPER_DATA_DIR || fileURLToPath(new URL("./data/", import.meta.url));
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const text = value => ({ type: "text", text: value });
const tools = [
  { name: "search_prompts", description: "Find saved regular prompts by words in their title, collection, tags, or text.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, additionalProperties: false } },
  { name: "get_prompt", description: "Read a saved prompt by ID. Supply values to fill its placeholders, or omit values to read its template.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, values: { type: "object", additionalProperties: { type: "string" } } }, required: ["id"], additionalProperties: false } },
].map(tool => ({ ...tool, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }));

function promptName(row) {
  const slug = row.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "prompt";
  return slug + "-" + createHash("sha256").update(row.id).digest("hex").slice(0, 12);
}

function library({ id, offset } = {}) {
  let db;
  try {
    db = new DatabaseSync(path.join(directory, "library.sqlite"), { readOnly: true });
    const sql = `SELECT id, json_extract(payload,'$.title') AS title, json_extract(payload,'$.content') AS content,
      json_extract(payload,'$.kind') AS kind, json_extract(payload,'$.collection') AS collection,
      json_extract(payload,'$.tags') AS tags FROM prompts WHERE coalesce(json_extract(payload,'$.deletedAt'),'')=''`;
    if (id !== undefined) return db.prepare(sql + " AND id=?").all(id);
    const ordered = sql + " ORDER BY title COLLATE NOCASE, id";
    if (offset !== undefined) return db.prepare(ordered + " LIMIT 51 OFFSET ?").all(offset);
    return db.prepare(ordered).all();
  } catch { throw Object.assign(new Error("Open Prompt Keeper first and use the data directory from Workspace settings → Copy MCP config."), { code: -32603 }); }
  finally { db?.close(); }
}
function invalid(message) { throw Object.assign(new Error(message), { code: -32602 }); }
function render(prompt, values) {
  if (!prompt) invalid("Saved prompt not found.");
  if (!values || typeof values !== "object" || Array.isArray(values) || Object.values(values).some(v => typeof v !== "string")) invalid("Supply text values for the prompt inputs.");
  const missing = itemVariables(prompt).filter(key => !Object.hasOwn(values, key) || !values[key].trim());
  if (missing.length) invalid("Fill these prompt inputs: " + missing.join(", "));
  return itemText(prompt, values);
}
function handle(method, params) {
  switch (method) {
    case "initialize":
      return { protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {}, prompts: {} }, serverInfo: { name: "prompt-keeper", version: installedRelease.version } };
    case "ping": return {};
    case "tools/list": return { tools };
    case "tools/call": {
      const args = params.arguments ?? {};
      if (params.name === "search_prompts") {
        if (args.query !== undefined && typeof args.query !== "string") invalid("Use a text search query.");
        const terms = (args.query || "").toLowerCase().split(/\s+/).filter(Boolean);
        const hits = library().filter(p => {
          if (!terms.length) return true;
          const text = [p.title, p.collection, ...JSON.parse(p.tags || "[]"), p.content].join("\n").toLowerCase();
          return terms.every(term => text.includes(term));
        });
        const matches = hits.slice(0, 50).map(p => ({
          id: p.id, title: p.title, collection: p.collection, tags: JSON.parse(p.tags || "[]"), variables: itemVariables(p),
        }));
        return { content: [text(JSON.stringify({ matches, total: hits.length }))] };
      }
      if (params.name !== "get_prompt") invalid("Unknown tool.");
      const prompt = typeof args.id === "string" ? library({ id: args.id })[0] : null;
      try {
        if (!prompt) invalid("Saved prompt not found.");
        return { content: [text(args.values === undefined ? prompt.content : render(prompt, args.values))] };
      } catch (error) { return { isError: true, content: [text(error.message)] }; }
    }
    case "prompts/list": {
      const offset = Number(params.cursor ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0) invalid("Invalid cursor.");
      const prompts = library({ offset }), page = prompts.slice(0, 50);
      return { prompts: page.map(p => ({ name: promptName(p), title: p.title, description: p.title + " · " + p.collection,
        arguments: itemVariables(p).map(name => ({ name, required: true })) })),
        ...(page.length < prompts.length ? { nextCursor: String(offset + page.length) } : {}) };
    }
    case "prompts/get": {
      const prompt = library().find(p => promptName(p) === params.name);
      const content = render(prompt, params.arguments ?? {});
      return { description: prompt.title, messages: [{ role: "user", content: text(content) }] };
    }
    default: throw Object.assign(new Error("Method not found."), { code: -32601 });
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  let id = null;
  try {
    let message;
    try { message = JSON.parse(line); } catch { throw Object.assign(new Error("Invalid JSON."), { code: -32700 }); }
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") throw Object.assign(new Error("Invalid request."), { code: -32600 });
    if (message.id === undefined) continue;
    id = message.id;
    const result = handle(message.method, message.params ?? {});
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  } catch (error) {
    console.log(JSON.stringify({ jsonrpc: "2.0", id, error: { code: Number.isInteger(error.code) ? error.code : -32603, message: error.message } }));
  }
}
