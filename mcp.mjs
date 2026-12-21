import { createHash } from "node:crypto";
import { installedRelease } from "./release.mjs";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAgentAccess } from "./agent-access.mjs";
import { inputOptions, itemText, itemVariables } from "./template.js";

const directory = process.env.PROMPT_KEEPER_DATA_DIR || fileURLToPath(new URL("./data/", import.meta.url));
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const text = value => ({ type: "text", text: value });
const tools = [
  { name: "search_prompts", description: "Find available prompts by /shortcut or words in their title, collection, tags, or text.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, additionalProperties: false } },
  { name: "get_prompt", description: "Read a saved prompt by ID or /shortcut. Supply values to fill its placeholders, or omit values to read its template.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, values: { type: "object", additionalProperties: { type: "string" } } }, required: ["id"], additionalProperties: false } },
].map(tool => ({ ...tool, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }));

function promptName(row) {
  if (row.shortcut && !row.ambiguous) return row.shortcut.slice(1);
  const slug = row.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "prompt";
  return slug + "-" + createHash("sha256").update(row.id).digest("hex").slice(0, 12);
}

function library({ id, offset } = {}) {
  const access = readAgentAccess(directory);
  if (access.mode === "off") return [];
  let db;
  try {
    db = new DatabaseSync(path.join(directory, "library.sqlite"), { readOnly: true });
    let sql = `SELECT id, json_extract(payload,'$.shortcut') AS shortcut, json_extract(payload,'$.title') AS title, json_extract(payload,'$.content') AS content,
      json_extract(payload,'$.kind') AS kind, json_extract(payload,'$.collection') AS collection,
      json_extract(payload,'$.tags') AS tags FROM prompts WHERE coalesce(json_extract(payload,'$.deletedAt'),'')=''`;
    const args = [];
    if (access.mode === "selected") {
      sql += " AND id IN (SELECT value FROM json_each(?))";
      args.push(JSON.stringify(access.ids));
    } else {
      sql += " AND coalesce(json_extract(payload,'$.kind'),'') != 'command' AND lower(trim(coalesce(json_extract(payload,'$.collection'),''))) != 'terminal commands'";
    }
    if (id !== undefined) {
      if (!id.startsWith("/")) return db.prepare(sql + " AND id=?").all(...args, id);
      return db.prepare(sql + " AND shortcut=? LIMIT 2").all(...args, id.toLowerCase());
    }
    const ordered = sql + " ORDER BY title COLLATE NOCASE, id";
    const rows = offset !== undefined ? db.prepare(ordered + " LIMIT 51 OFFSET ?").all(...args, offset) : db.prepare(ordered).all(...args);
    if (rows.some(p => p.shortcut)) {
      // Count only visible items, including those outside the current page.
      const collisions = db.prepare("SELECT shortcut FROM (" + sql + ") WHERE shortcut IS NOT NULL GROUP BY shortcut HAVING count(*)>1").all(...args);
      const duplicates = new Set(collisions.map(row => row.shortcut));
      for (const row of rows) row.ambiguous = duplicates.has(row.shortcut);
    }
    return rows;
  } catch { throw Object.assign(new Error("Open Prompt Keeper first and use the data directory from Workspace settings → Copy MCP config."), { code: -32603 }); }
  finally { db?.close(); }
}
function invalid(message) { throw Object.assign(new Error(message), { code: -32602 }); }
function uniquePrompt(rows) {
  if (rows.length > 1) invalid("Multiple prompts use this shortcut. Use a prompt ID or rename the shortcut in Prompt Keeper.");
  return rows[0];
}
function render(prompt, values) {
  if (!prompt) invalid("Saved prompt not found.");
  if (!values || typeof values !== "object" || Array.isArray(values) || Object.values(values).some(v => typeof v !== "string")) invalid("Supply text values for the prompt inputs.");
  const options = inputOptions(prompt);
  const filled = Object.assign(Object.create(null), values);
  for (const [key, choices] of Object.entries(options)) {
    filled[key] ??= choices[0];
    if (choices.length > 1 && !choices.includes(filled[key])) invalid("Choose a listed value for " + key + ".");
  }
  const missing = itemVariables(prompt).filter(key => !filled[key]?.trim());
  if (missing.length) invalid("Fill these prompt inputs: " + missing.join(", "));
  return itemText(prompt, filled);
}
function promptArguments(p) {
  const options = inputOptions(p);
  return itemVariables(p).map(name => options[name]
    ? { name, required: false, description: (options[name].length > 1 ? "Choices " + options[name].join(", ") + ". " : "") + "Default " + options[name][0] }
    : { name, required: true });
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
          const text = [p.title, p.shortcut, p.collection, ...JSON.parse(p.tags || "[]"), p.content].join("\n").toLowerCase();
          return terms.every(term => text.includes(term));
        });
        const matches = hits.slice(0, 50).map(p => ({
          id: p.id, title: p.title, ...(p.shortcut && !p.ambiguous ? { shortcut: p.shortcut } : {}), collection: p.collection, tags: JSON.parse(p.tags || "[]"), variables: itemVariables(p),
        }));
        return { content: [text(JSON.stringify({ matches, total: hits.length }))] };
      }
      if (params.name !== "get_prompt") invalid("Unknown tool.");
      try {
        const prompt = typeof args.id === "string" ? uniquePrompt(library({ id: args.id })) : null;
        if (!prompt) invalid("Saved prompt not found.");
        return { content: [text(args.values === undefined ? prompt.content : render(prompt, args.values))] };
      } catch (error) { return { isError: true, content: [text(error.message)] }; }
    }
    case "prompts/list": {
      const offset = Number(params.cursor ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0) invalid("Invalid cursor.");
      const prompts = library({ offset }), page = prompts.slice(0, 50);
      return { prompts: page.map(p => ({ name: promptName(p), title: p.title, description: p.title + " · " + p.collection,
        arguments: promptArguments(p) })),
        ...(page.length < prompts.length ? { nextCursor: String(offset + page.length) } : {}) };
    }
    case "prompts/get": {
      const prompt = uniquePrompt(params.name?.startsWith("/") ? library({ id: params.name })
        : library().filter(p => promptName(p) === params.name || (p.ambiguous && p.shortcut === "/" + params.name)));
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
