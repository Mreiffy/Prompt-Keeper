import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sharedBanksClient } from "./shared-client.mjs";
import { controlToken, createLocalAccess, listenerProof, matches, readControlKey } from "./local-access.mjs";
import { atomicWrite, LibraryStorage } from "./storage.mjs";
import { checkForUpdate, installedRelease } from "./release.mjs";
import { portableBackups } from "./portable-backup.mjs";
import { readAgentAccess, writeAgentAccess } from "./agent-access.mjs";
import { isCommand } from "./template.js";
import { createPhoneBridge } from "./phone.mjs";
import { colorField } from "./prompt-colors.js";
import { readVault, validVault, writeVault } from "./vault-store.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = process.env.PROMPT_KEEPER_DATA_DIR
  ? path.resolve(process.env.PROMPT_KEEPER_DATA_DIR)
  : path.join(__dirname, "data");
const HOST = process.env.PROMPT_KEEPER_HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || process.env.PROMPT_KEEPER_PORT || 5179);
const DEFAULT_CWD = process.env.PROMPT_KEEPER_WORKDIR || process.cwd();
const MAX_BODY_BYTES = 8_000_000;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 1_000_000;
const SESSION_TOKEN = randomBytes(32).toString("hex");
const packagedWindows = process.platform === "win32" && process.env.PROMPT_KEEPER_PACKAGED === "windows";
process.umask(0o077);
let localAccess;
let running = false;

if (!["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  throw new Error("Prompt Keeper is a private desktop app and must bind to a loopback address.");
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};
const PUBLIC_FILES = new Set(["/index.html", "/app.js", "/preferences.js", "/phone-settings.js", "/vendor/uqr-0.1.3.js", "/prompt-colors.js", "/browser-access.js", "/appearance.js", "/template.js", "/vault.js", "/shared.js", "/vault-crypto.js", "/encryption.js", "/vault-format.js", "/styles.css", "/icon.svg", "/vendor/lucide.min.js", "/vendor/diff-9.0.0.min.js", "/data/suggestions.json"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function nowIso() {
  return new Date().toISOString();
}

function starterStore() {
  const now = nowIso();
  const { suggestions } = JSON.parse(readFileSync(new URL("./data/suggestions.json", import.meta.url), "utf8"));
  const starterPrompts = suggestions.filter(template => template.starter).map(template => ({
    ...template, id: "prompt-" + template.id, notes: template.why, createdAt: now, updatedAt: now,
  }));
  return {
    version: 2,
    prompts: [
      ...starterPrompts,
      {
        id: "prompt-refactor-map",
        title: "Refactor map",
        content:
          "Inspect {{path}} and propose the smallest refactor that improves clarity without changing behavior. Return risks, exact files, and the test plan.",
        collection: "Code",
        tags: ["code", "review", "planning"],
        notes: "Good first pass before touching a messy module.",
        favorite: true,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: "",
        useCount: 0,
      },
      {
        id: "prompt-bug-hunt",
        title: "Bug hunt",
        content:
          "Find the root cause of {{symptom}} in this repo. Do not patch until you can name the failing path, the responsible state transition, and a focused regression test.",
        collection: "Debugging",
        tags: ["debugging", "code"],
        notes: "",
        favorite: false,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: "",
        useCount: 0,
      },
      {
        id: "prompt-product-critique",
        title: "Product critique",
        content:
          "Critique {{feature}} as if you were the most impatient expert user. Rank the top five UX failures by damage, then propose concrete interface changes.",
        collection: "Product",
        tags: ["product", "design"],
        notes: "Useful when a screen feels fine but still lacks force.",
        favorite: false,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: "",
        useCount: 0,
      },
    ],
  };
}

function cleanString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function cleanCollection(value) {
  const collection = cleanString(value).trim().slice(0, 80);
  return collection || "General";
}

function cleanTags(value) {
  const tags = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return [...new Set(tags.filter((v) => typeof v === "string").flatMap((v) => v.split(",")).map((tag) => tag.trim().replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 50);
}

function cleanDate(value, fallback = "") {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : fallback;
}

function inferCollection(raw, tags) {
  if (cleanString(raw?.collection).trim()) return cleanCollection(raw.collection);
  const corpus = [cleanString(raw?.title), cleanString(raw?.content), tags.join(" ")].join(" ").toLowerCase();
  if (corpus.includes("debug") || corpus.includes("bug") || corpus.includes("root cause")) return "Debugging";
  if (corpus.includes("product") || corpus.includes("design") || corpus.includes("ux")) return "Product";
  if (corpus.includes("review") || corpus.includes("refactor") || corpus.includes("code") || corpus.includes("test")) return "Code";
  return "General";
}

function normalizeVersion(raw, index = 0) {
  return {
    id: cleanString(raw?.id, `version-${Date.now()}-${index}`).slice(0, 120),
    label: cleanString(raw?.label, `Version ${index + 1}`).trim().slice(0, 120) || `Version ${index + 1}`,
    createdAt: cleanDate(raw?.createdAt),
    updatedAt: cleanDate(raw?.updatedAt),
    title: cleanString(raw?.title, "Untitled prompt").trim().slice(0, 180) || "Untitled prompt",
    content: cleanString(raw?.content).slice(0, 200_000),
    collection: cleanCollection(raw?.collection),
    tags: cleanTags(raw?.tags),
    notes: cleanString(raw?.notes).slice(0, 20_000),
    ...(raw?.sessionId ? { sessionId: cleanString(raw.sessionId).slice(0, 120) } : {}),
  };
}

function normalizePrompt(raw, index = 0) {
  const now = nowIso();
  const tags = cleanTags(raw?.tags);

  return {
    id: cleanString(raw?.id, `prompt-${Date.now()}-${index}`).slice(0, 120),
    title: cleanString(raw?.title, "Untitled prompt").trim().slice(0, 180) || "Untitled prompt",
    content: cleanString(raw?.content).slice(0, 200_000),
    collection: inferCollection(raw, tags),
    ...(raw?.kind === "command" ? { kind: "command" } : {}),
    tags,
    notes: cleanString(raw?.notes).slice(0, 20_000),
    favorite: Boolean(raw?.favorite),
    ...colorField(raw?.color),
    ...(raw?.pinned === true ? { pinned: true } : {}),
    ...(typeof raw?.shortcut === "string" && /^\/[a-z0-9_-]{1,32}$/.test(raw.shortcut) ? { shortcut: raw.shortcut } : {}),
    deletedAt: cleanDate(raw?.deletedAt),
    createdAt: cleanDate(raw?.createdAt, now),
    updatedAt: cleanDate(raw?.updatedAt, now),
    lastUsedAt: cleanDate(raw?.lastUsedAt),
    useCount: Number.isFinite(Number(raw?.useCount)) ? Math.max(0, Number(raw.useCount)) : 0,
    versions: Array.isArray(raw?.versions) ? raw.versions.filter((v) => v && typeof v === "object").map(normalizeVersion) : [],
    ...(raw?.editSessionId ? { editSessionId: cleanString(raw.editSessionId).slice(0, 120) } : {}),
  };
}

function normalizeStore(raw) {
  const prompts = Array.isArray(raw?.prompts) ? raw.prompts : [];
  const seen = new Set();
  return {
    version: 2,
    prompts: prompts.map(normalizePrompt).map((prompt, index) => {
      let id = prompt.id || `prompt-${Date.now()}-${index}`;
      while (seen.has(id)) id = `${id}-${index}`;
      seen.add(id);
      return { ...prompt, id };
    }),
  };
}

const sharedRequest = sharedBanksClient(DATA_DIR);
const storage = new LibraryStorage(DATA_DIR, { normalize: normalizeStore, starter: starterStore });
const portable = portableBackups(storage, DATA_DIR);
const phone = createPhoneBridge({
  securityHeaders: SECURITY_HEADERS, readBody: readRequestBody,
  library: {
    read: readStoreRecord, write: writeStore, index: () => storage.currentPrompts(),
    revision: () => storage.revision(), release: installedRelease,
    agentMode: () => readAgentAccess(DATA_DIR).mode,
  },
});
process.once("exit", () => phone.stop());
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { phone.stop(); process.exit(0); });
}
function readStoreRecord(ids) {
  try {
    return storage.read(ids);
  } catch {
    throw new HttpError(500, "The library cannot be read. It was not overwritten. Open Backups to recover it.");
  }
}

function writeStore(store, expectedRevision, compact = false) {
  if (!expectedRevision) throw new HttpError(428, "Reload the app before saving. A library revision is required.");
  let changes;
  if (Array.isArray(store?.changes)) {
    changes = new Map();
    for (const prompt of store.changes) {
      if (!prompt || typeof prompt.id !== "string" || changes.has(prompt.id)) throw new HttpError(422, "Invalid prompt changes.");
      changes.set(prompt.id, prompt);
    }
  }
  // Legacy IDs that normalize to a different value require whole-library deduplication.
  const partial = compact && Boolean(changes) && store.changes.every(p => p.id && p.id.length <= 120);
  const current = readStoreRecord(partial ? [...changes.keys()] : undefined);
  if (expectedRevision !== current.revision) throw new HttpError(409, "The library changed in another window.");
  const priorById = new Map(current.store.prompts.map(prompt => [prompt.id, prompt]));
  if (changes) {
    const prompts = current.store.prompts.map(prompt => changes.get(prompt.id) || prompt);
    for (const [id, prompt] of changes) if (!priorById.has(id)) prompts.push(prompt);
    store = { version: 2, prompts };
  }
  if (!store || !Array.isArray(store.prompts) || store.prompts.length > 5000 || store.prompts.some((p) => !p || typeof p !== "object" || Array.isArray(p) || typeof p.content !== "string" || typeof p.title !== "string" || p.content.length > 200000 || p.title.length > 180 || (typeof p.notes === "string" && p.notes.length > 20000))) {
    throw new HttpError(422, "Invalid prompt library. Check prompt names, content, and size limits.");
  }
  const normalized = normalizeStore(store);
  const fields = ["title", "content", "collection", "tags", "notes"];
  for (const prompt of normalized.prompts) {
    const previous = priorById.get(prompt.id);
    if (!previous) continue;
    if (isCommand(previous) && !isCommand(prompt)) prompt.kind = "command";
    const changed = fields.some((key) => JSON.stringify(prompt[key]) !== JSON.stringify(previous[key]));
    prompt.createdAt = previous.createdAt;
    prompt.updatedAt = changed ? nowIso() : previous.updatedAt;
    // A stale or incomplete client must never silently erase an existing restore point.
    const known = new Set(prompt.versions.map((version) => version.id));
    const savedVersions = new Map(previous.versions.map((version) => [version.id, version]));
    prompt.versions = prompt.versions.map((version) => savedVersions.get(version.id) || version);
    prompt.versions.push(...previous.versions.filter((version) => !known.has(version.id)));
    if (changed && !prompt.versions.some((version) => version.updatedAt === previous.updatedAt && fields.every((key) => JSON.stringify(version[key]) === JSON.stringify(previous[key])))) {
      prompt.versions.unshift({ id: `version-${randomUUID()}`, label: "Before editing", createdAt: nowIso(), updatedAt: previous.updatedAt, ...(prompt.editSessionId ? { sessionId: prompt.editSessionId } : {}), ...Object.fromEntries(fields.map((key) => [key, previous[key]])) });
    }
  }
  storage.dailyBackup();
  let record;
  try { record = storage.write(normalized, expectedRevision, { partial }); }
  catch (error) {
    if (error.status === 409 || error.status === 422) throw new HttpError(error.status, error.message);
    throw error;
  }
  if (!partial) return record;
  for (const prompt of record.store.prompts) {
    const known = new Set(priorById.get(prompt.id)?.versions.map(version => version.id));
    prompt.versions = prompt.versions.map(version => known.has(version.id) ? { id: version.id } : version);
  }
  return { revision: record.revision, changes: record.store.prompts };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(payload.revision ? { ETag: payload.revision } : {}),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function readRequestBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "Request body is too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function safeStaticPath(urlPath) {
  const requested = decodeURIComponent(urlPath);
  const normalized = requested === "/" ? "/index.html" : requested === "/favicon.ico" ? "/icon.svg" : requested;
  return PUBLIC_FILES.has(normalized) ? path.join(__dirname, normalized) : null;
}

function resolveTool(name) {
  const windows = process.platform === "win32";
  const npmEntry = name === "codex" ? "@openai/codex/bin/codex.js" : "@anthropic-ai/claude-code/cli.js";
  for (const directory of (process.env.PATH || "").split(path.delimiter).filter(directory => path.isAbsolute(directory))) {
    const executable = path.resolve(directory, windows ? name + ".exe" : name);
    try {
      accessSync(executable, constants.X_OK);
      if (statSync(executable).isFile()) return { executable, prefix: [] };
    } catch { /* Try the next candidate. */ }
    if (windows) {
      // Start npm-installed CLIs with Node directly, without a command shell.
      const script = path.resolve(directory, "node_modules", npmEntry);
      if (statSync(script, { throwIfNoEntry: false })?.isFile()) return { executable: process.execPath, prefix: [script] };
    }
  }
  return null;
}

function commandForTool(tool) {
  if (tool === "codex-exec") return { command: "codex", args: ["exec", "--skip-git-repo-check", "-"] };
  if (tool === "claude-print") return { command: "claude", args: ["--print"] };
  return null;
}

function runTool({ tool, prompt, cwd }, res) {
  const spec = commandForTool(tool);
  if (!spec) throw new HttpError(422, "Unsupported tool.");
  const program = resolveTool(spec.command);
  if (!program) throw new HttpError(422, `${spec.command} CLI is not installed or not on PATH.`);
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 200000) throw new HttpError(422, "Prompt is empty or exceeds 200,000 characters.");
  if (running) throw new HttpError(409, "Another prompt is still running. Wait for it to finish.");

  const runCwd = typeof cwd === "string" && cwd.trim() ? cwd.trim() : DEFAULT_CWD;
  if (!existsSync(runCwd) || !statSync(runCwd).isDirectory()) {
    throw new HttpError(422, "Working directory does not exist.");
  }

  return new Promise((resolve) => {
    running = true;
    const startedAt = Date.now();
    const child = spawn(program.executable, [...program.prefix, ...spec.args], {
      cwd: runCwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let truncated = false;
    let outputBytes = 0;
    let forceKill;
    let settled = false;
    const stop = () => {
      child.kill("SIGTERM");
      forceKill ??= setTimeout(() => child.kill("SIGKILL"), 2000);
      forceKill.unref();
    };
    const disconnected = () => { if (!res.writableEnded) stop(); };
    res.on("close", disconnected);
    const cleanup = () => {
      if (settled) return;
      settled = true;
      running = false;
      clearTimeout(timer);
      clearTimeout(forceKill);
      res.removeListener("close", disconnected);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, RUN_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      const remaining = Math.max(0, MAX_OUTPUT_BYTES - outputBytes);
      stdout += chunk.subarray(0, remaining).toString("utf8");
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) { truncated = true; stop(); }
    });
    child.stderr.on("data", (chunk) => {
      const remaining = Math.max(0, MAX_OUTPUT_BYTES - outputBytes);
      stderr += chunk.subarray(0, remaining).toString("utf8");
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) { truncated = true; stop(); }
    });
    child.on("error", (error) => {
      cleanup();
      resolve({
        exitCode: 127,
        stdout,
        stderr: `${stderr}${error.message}`,
        durationMs: Date.now() - startedAt,
        timedOut,
        truncated,
      });
    });
    child.on("close", (exitCode) => {
      cleanup();
      resolve({
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
        timedOut,
        truncated,
      });
    });

    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

function compareBackup(archived, current) {
  const byId = new Map(current.map(p => [p.id, p]));
  const backedUp = new Set(archived.map(p => p.id));
  // The full restore also keeps current-only items in Trash. Count those owners
  // before assigning shortcuts, including duplicates from older backups.
  const preserved = current.filter(p => !backedUp.has(p.id));
  const counts = new Map();
  for (const { shortcut } of [...archived, ...preserved]) {
    if (shortcut) counts.set(shortcut, (counts.get(shortcut) || 0) + 1);
  }
  const fields = ["title", "content", "collection", "tags", "notes", "favorite", "deletedAt", "shortcut", "pinned", "color"];
  const history = new Map();
  const restored = [];
  const prompts = archived.map(prompt => {
    const prior = byId.get(prompt.id);
    const skippedShortcut = counts.get(prompt.shortcut) > 1 && prior?.shortcut !== prompt.shortcut ? prompt.shortcut : "";
    if (skippedShortcut) {
      const keep = prior?.shortcut && !counts.has(prior.shortcut) ? prior.shortcut : undefined;
      if (keep) counts.set(keep, 1);
      prompt = { ...prompt, shortcut: keep };
    }
    restored.push(prompt);
    const known = new Set(prior?.versions.map(v => v.id));
    const missing = prompt.versions.filter(v => {
      if (known.has(v.id)) return false;
      known.add(v.id);
      return true;
    });
    if (prior && missing.length) {
      const versions = [...prior.versions, ...missing].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      history.set(prompt.id, { ...prior, versions });
    }
    const changed = prior && fields.some(key => JSON.stringify(prompt[key]) !== JSON.stringify(prior[key]));
    const status = !prior ? "add" : changed ? "change" : missing.length ? "history" : "unchanged";
    return { id:prompt.id, title:prompt.title, status, missingRevisions:missing.length,
      ...(prior && prior.color !== prompt.color ? { colorChange: [prior.color || "", prompt.color || ""] } : {}),
      ...(skippedShortcut ? { skippedShortcut, keptShortcut: prompt.shortcut } : {}) };
  });
  for (const prompt of preserved) {
    if (!prompt.deletedAt) prompts.push({ id: prompt.id, title: prompt.title, status: "trash" });
    restored.push({ ...prompt, deletedAt: prompt.deletedAt || nowIso() });
  }
  return { prompts, history, restored };
}

async function handleApi(req, res, url) {
  try {
    if (!["GET", "PUT", "POST"].includes(req.method)) throw new HttpError(405, "Method not allowed.");
    if (req.method === "GET" && url.pathname === "/api/health") {
      const health = { status: "ok", mode: "private-desktop", release: installedRelease, packagedWindows, browserHost };
      if (localAccess.authorized(req.headers["x-prompt-keeper-access"])) {
        try { readStoreRecord(); health.libraryAvailable = true; } catch { health.libraryAvailable = false; }
      }
      sendJson(res, 200, health);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/access") {
      if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new HttpError(415, "Use application/json.");
      const input = JSON.parse(await readRequestBody(req, 2048));
      let result;
      if (input?.action === "enroll") result = localAccess.enroll(input.code, input.publicKey);
      if (input?.action === "challenge") result = localAccess.challenge(input.id);
      if (input?.action === "resume") result = localAccess.resume(input);
      if (!result) throw new HttpError(401, "Use a new browser connection code from Prompt Keeper.");
      sendJson(res, 200, result);
      return;
    }
    // Native Quit can revoke the phone without a browser session or library access.
    if (req.method === "POST" && url.pathname === "/api/phone/stop" &&
        localAccess.canStopPhone(req.headers["x-prompt-keeper-stop-phone"])) {
      phone.stop();
      return sendJson(res, 200, phone.status());
    }
    if (!localAccess.authorized(req.headers["x-prompt-keeper-access"])) {
      res.setHeader("X-Prompt-Keeper-Authorization", "required");
      throw new HttpError(401, "Connect this browser from Prompt Keeper on this computer.");
    }
    if (req.method === "POST" && url.pathname === "/api/access/code") {
      if (req.headers["content-type"] !== "application/json") throw new HttpError(415, "Use application/json.");
      sendJson(res, 200, { code: localAccess.issueCode() });
      return;
    }
    if (req.method !== "GET") {
      if (req.headers["x-prompt-keeper-token"] !== SESSION_TOKEN) throw new HttpError(403, "Your app session changed. Reload before making changes.");
      if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new HttpError(415, "Use application/json.");
    }
    if (url.pathname === "/api/phone") {
      if (req.method === "GET") return sendJson(res, 200, phone.status());
      if (req.method === "POST") {
        const request = JSON.parse(await readRequestBody(req));
        return sendJson(res, 200, await phone.control(request));
      }
      throw new HttpError(405, "Method not allowed.");
    }
    if (req.method === "GET" && url.pathname === "/api/shared/session") {
      sendJson(res, 200, { sessionToken: SESSION_TOKEN });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/shared") {
      const { status, body } = await sharedRequest(JSON.parse(await readRequestBody(req)));
      sendJson(res, status, body);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/access/forget") {
      localAccess.forget();
      sendJson(res, 200, { forgotten: true });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/update") {
      try { sendJson(res, 200, await checkForUpdate()); }
      catch { throw new HttpError(503, "Couldn’t check GitHub. Try again or view the releases."); }
      return;
    }
    if (packagedWindows && req.method === "POST" && url.pathname === "/api/quit") {
      if (running) throw new HttpError(409, "Wait for the running task to finish.");
      res.once("finish", () => { phone.stop(); companion?.close(); server.close(); });
      sendJson(res, 200, { closed: true });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      if (req.headers["if-none-match"] && req.headers["if-none-match"] === storage.revision()) {
        res.writeHead(304, { ...SECURITY_HEADERS, ETag: req.headers["if-none-match"] });
        res.end();
        return;
      }
      sendJson(res, 200, {
        ...readStoreRecord(),
        meta: {
          release: installedRelease,
          canQuit: packagedWindows,
          defaultCwd: DEFAULT_CWD,
          platform: process.platform,
          sessionToken: SESSION_TOKEN,
          storage: "sqlite",
          backupWarning: storage.backupWarning || portable.status().warning,
          tools: {
            codexExec: Boolean(resolveTool("codex")),
            claudePrint: Boolean(resolveTool("claude")),
          },
        },
      });
      return;
    }

    if (url.pathname === "/api/portable") {
      if (req.method === "GET") return sendJson(res, 200, portable.status());
      if (req.method === "POST") {
        const input = JSON.parse(await readRequestBody(req, 121_000_000));
        try { return sendJson(res, 200, await portable.change(input)); }
        catch (error) {
          if (error.status === 422) throw new HttpError(422, error.message);
          throw error;
        }
      }
    }
    if (url.pathname === "/api/agent-access") {
      if (req.method === "GET") return sendJson(res, 200, readAgentAccess(DATA_DIR));
      if (req.method === "PUT") {
        const access = writeAgentAccess(DATA_DIR, JSON.parse(await readRequestBody(req)));
        if (!access) throw new HttpError(422, "Choose an agent access mode and valid prompts.");
        return sendJson(res, 200, access);
      }
    }
    if (req.method === "GET" && url.pathname === "/api/mcp-config") {
      sendJson(res, 200, { mcpServers: { "prompt-keeper": {
        command: process.execPath, args: [path.join(__dirname, "mcp.mjs")], env: { PROMPT_KEEPER_DATA_DIR: DATA_DIR },
      } } });
      return;
    }

    if (url.pathname === "/api/vault") {
      const file = path.join(DATA_DIR, "private.sqlite");
      if (req.method === "GET") {
        sendJson(res, 200, { ...readVault(file), sessionToken: SESSION_TOKEN });
      } else if (req.method === "PUT") {
        const expected = req.headers["if-match"];
        if (!expected) throw new HttpError(428, "A private vault revision is required.");
        const vault = JSON.parse(await readRequestBody(req));
        if (!validVault(vault)) throw new HttpError(422, "Invalid encrypted vault.");
        const revision = writeVault(file, vault, expected);
        if (!revision) throw new HttpError(409, "Private prompts changed in another window. Close and reopen the vault to recover your draft with the latest prompts.");
        sendJson(res, 200, { revision });
      } else throw new HttpError(405, "Method not allowed.");
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/backups") {
      let revision = "unavailable";
      try { revision = readStoreRecord().revision; } catch {}
      sendJson(res, 200, { backups: storage.listBackups(), libraryRevision: revision, warning: storage.backupWarning, sessionToken: SESSION_TOKEN });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/backups") {
      const current = readStoreRecord();
      if (req.headers["if-match"] !== current.revision) throw new HttpError(409, "The library changed. Refresh the backup list.");
      sendJson(res, 201, { backup: storage.createBackup("manual", current.store) });
      return;
    }
    const backupRoute = url.pathname.match(/^\/api\/backups\/([^/]+)(\/restore)?$/);
    if (backupRoute) {
      const restoring = req.method === "POST" && backupRoute[2];
      const historyOnly = restoring && JSON.parse(await readRequestBody(req, 1024) || "{}")?.historyOnly === true;
      let backup;
      try { backup = storage.readBackup(decodeURIComponent(backupRoute[1])); }
      catch { throw new HttpError(422, "This backup could not be verified. Nothing was changed."); }
      let current = null;
      try { current = readStoreRecord(); } catch {}
      const libraryRevision = current?.revision || "unavailable";
      const { prompts, history, restored } = compareBackup(backup.store.prompts, current?.store.prompts || []);
      if (req.method === "GET" && !backupRoute[2]) {
        sendJson(res, 200, { backup: { id: backup.id, createdAt: backup.createdAt, reason: backup.reason, promptCount: backup.promptCount, revisionCount: backup.revisionCount }, prompts, libraryRevision, recovering: !current });
        return;
      }
      if (restoring) {
        if (req.headers["if-match"] !== libraryRevision) throw new HttpError(409, "The library changed. Review the backup again before restoring.");
        if (historyOnly && !current) throw new HttpError(409, "Recover the library before restoring individual revisions.");
        let record;
        const onlyHistoryDiffers = prompts.every(p => p.status === "history" || p.status === "unchanged");
        if (current && (historyOnly || onlyHistoryDiffers)) {
          if (!history.size) return sendJson(res, 200, current);
          storage.createBackup("before-restore", current.store);
          record = writeStore({ changes:[...history.values()] }, current.revision);
        } else if (current) {
          storage.createBackup("before-restore", current.store);
          record = writeStore({ version: 2, prompts: restored }, current.revision);
        } else record = storage.recover(normalizeStore({ version: 2, prompts: restored }));
        sendJson(res, 200, record);
        return;
      }
    }

    if (req.method === "PUT" && url.pathname === "/api/state") {
      const body = await readRequestBody(req);
      const record = writeStore(JSON.parse(body || "{}"), req.headers["if-match"], req.headers["x-prompt-keeper-response"] === "changes");
      sendJson(res, 200, record);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/run") {
      const body = await readRequestBody(req);
      const payload = JSON.parse(body || "{}");
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new HttpError(422, "Invalid run request.");
      const result = await runTool(payload, res);
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 404, { error: "Not found." });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 : 500;
    sendJson(res, status, { error: status === 500 && !(error instanceof HttpError) ? "Couldn't complete the request. Keep this window open and retry." : error.message });
  }
}

async function serve(req, res) {
  try {
    const host = new URL(`http://${req.headers.host || "invalid"}`);
    const localPort = String(req.socket.localPort);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host.hostname) || (host.port || "80") !== localPort) throw new HttpError(403, "Local requests only.");
    const url = new URL(req.url || "/", host.origin);
    // Chromium may mark extension-worker probes cross-site, with or without an extension Origin.
    const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || "");
    if (req.method === "GET" && url.pathname === "/api/health" &&
        (extensionOrigin || (!req.headers.origin && req.headers["sec-fetch-site"] === "cross-site"))) {
      sendJson(res, 200, { status: "ok", mode: "private-desktop" });
      return;
    }
    if (req.headers.origin && req.headers.origin !== host.origin) throw new HttpError(403, "Cross-origin requests are not allowed.");
    // The extension opens the public picker document from its toolbar. All data
    // requests still originate inside the loopback app after that navigation.
    if (req.headers["sec-fetch-site"] === "cross-site") {
      const navigation = req.method === "GET" && url.pathname === "/" &&
        req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document";
      if (!navigation) throw new HttpError(403, "Cross-site requests are not allowed.");
    }
    const challenge = req.headers["x-prompt-keeper-challenge"];
    if (req.method === "GET" && /^[a-f0-9]{32}$/.test(challenge || "") &&
        ["/", "/index.html", "/api/health"].includes(url.pathname))
      res.setHeader("X-Prompt-Keeper-Proof", localAccess.proof(challenge));
    if (url.pathname.startsWith("/api/")) { await handleApi(req, res, url); return; }
    if (!["GET", "HEAD"].includes(req.method)) throw new HttpError(405, "Method not allowed.");
    const fullPath = safeStaticPath(url.pathname);
    if (!fullPath || !existsSync(fullPath) || !statSync(fullPath).isFile()) { sendText(res, 404, "Not found"); return; }
    const body = readFileSync(fullPath);
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[path.extname(fullPath).toLowerCase()] || "application/octet-stream", "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (error) {
    sendText(res, error instanceof HttpError ? error.status : 400, error instanceof HttpError ? error.message : "Invalid request");
  }
}

function localServer() {
  const instance = createServer(serve);
  instance.requestTimeout = 30_000;
  instance.headersTimeout = 15_000;
  return instance;
}
const server = localServer();
let companion, browserHost = HOST === "::1" ? "[::1]" : "127.0.0.1";
try { readStoreRecord(); storage.dailyBackup(); portable.daily(); } catch { /* Recovery remains available when the library cannot be opened. */ }
setInterval(() => { storage.dailyBackup(); portable.daily(); }, 60 * 60 * 1000).unref();
function openBrowser(port, code, host) {
  if (!/^PKL-[0-9a-f]{32}$/.test(code) || !["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("Invalid browser handoff.");
  const url = `http://${host}:${port}/#connect=${code}`;
  // The OS and browser process lists see only a path. The one-use code stays in the user's file.
  const handoff = path.join(DATA_DIR, "open-browser-" + port + ".html");
  atomicWrite(handoff, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>Open Prompt Keeper</title><a href="${url}">Open Prompt Keeper</a>`);
  const target = pathToFileURL(handoff).href;
  const windows = process.platform === "win32";
  const executable = windows ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe") : process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  const child = spawn(executable, windows ? ["url.dll,FileProtocolHandler", target] : [target], { detached: true, stdio: "ignore" });
  child.on("error", () => console.error("Could not open the default browser. Open Workspace settings in the app to get a browser connection code."));
  child.unref();
}

const openOnStart = process.argv.includes("--open");
server.on("error", async error => {
  if (openOnStart && error.code === "EADDRINUSE") {
    try {
      const key = readControlKey(DATA_DIR, PORT);
      const nonce = randomBytes(16).toString("hex");
      const base = `http://${HOST === "::1" ? "[::1]" : HOST}:${PORT}`;
      const response = await fetch(base + "/api/health", { headers: { "X-Prompt-Keeper-Challenge": nonce }, signal: AbortSignal.timeout(2000), redirect: "error" });
      if (response.ok && matches(response.headers.get("x-prompt-keeper-proof"), listenerProof(key, nonce))) {
        const existing = await response.json();
        if (existing.mode === "private-desktop") {
          if (packagedWindows && (!existing.packagedWindows || existing.release?.build !== installedRelease.build || existing.release?.version !== installedRelease.version)) {
            console.error("Close the other running copy of Prompt Keeper before opening this download.");
            process.exitCode = 1;
            return;
          }
          const code = await fetch(base + "/api/access/code", { method: "POST", redirect: "error", signal: AbortSignal.timeout(2000),
            headers: { "Content-Type": "application/json", "X-Prompt-Keeper-Access": controlToken(key) } });
          if (!code.ok) throw new Error("Browser authorization failed.");
          openBrowser(PORT, (await code.json()).code, existing.browserHost);
          return;
        }
      }
    } catch { /* Report the occupied port below. */ }
  }
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(PORT, HOST === "localhost" ? "127.0.0.1" : HOST, async () => {
  const port = server.address().port;
  localAccess = createLocalAccess(DATA_DIR, port);
  // A browser resolves localhost to either loopback family. Reserve both before handing it a code.
  companion = localServer();
  const both = await new Promise(resolve => {
    companion.once("error", error => resolve(["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(error.code)));
    companion.listen({ port, host: HOST === "::1" ? "127.0.0.1" : "::1", ipv6Only: true }, () => resolve(true));
  });
  if (both) browserHost = "localhost";
  console.log(`Prompt Keeper running at http://${HOST === "::1" ? "[::1]" : HOST}:${port}`);
  if (openOnStart) openBrowser(port, localAccess.issueCode(), browserHost);
  else if (process.stdout.isTTY) console.log("To connect a browser, run npm start -- --open in another terminal.");
});
