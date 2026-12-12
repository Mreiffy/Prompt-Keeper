import { readFileSync } from "node:fs";
import path from "node:path";
import { atomicWrite } from "./storage.mjs";

function normalize(access) {
  if (!["off", "regular", "selected"].includes(access?.mode) || !Array.isArray(access.ids) ||
      access.ids.length > 5000 || !access.ids.every(id => typeof id === "string" && id.length <= 120)) return null;
  return { mode: access.mode, ids: [...new Set(access.ids)] };
}

export function readAgentAccess(directory) {
  // Read on every MCP request, including requests from already-running agents.
  const closed = { mode: "off", ids: [] };
  try {
    return normalize(JSON.parse(readFileSync(path.join(directory, "agent-access.json"), "utf8"))) || closed;
  } catch (error) {
    return error.code === "ENOENT" ? { mode: "regular", ids: [] } : closed;
  }
}
export function writeAgentAccess(directory, value) {
  const access = normalize(value);
  if (!access) return null;
  atomicWrite(path.join(directory, "agent-access.json"), JSON.stringify(access));
  return access;
}
