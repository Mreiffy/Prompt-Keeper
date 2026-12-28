import { createServer } from "node:http";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { browserKey, signedChallenge, matches } from "./local-access.mjs";
import { isCommand } from "./template.js";
import { cleanColor } from "./prompt-colors.js";
import { inspectNetwork, servePrivately, trustedRequest } from "./phone-network.mjs";

const minute = 60_000;
const random = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const files = new Map([
  ["/", ["phone.html", "text/html"]],
  ["/phone.js", ["phone.js", "text/javascript"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/phone.css", ["phone.css", "text/css"]],
  ["/manifest.webmanifest", ["phone.webmanifest", "application/manifest+json"]],
  ["/icon.svg", ["icon.svg", "image/svg+xml"]],
  ["/phone-icon.png", ["phone-icon.png", "image/png"]],
  ...["browser-access", "appearance", "template", "prompt-colors", "phone-offline", "phone-copy", "encryption", "vendor/lucide.min"]
    .map(name => ["/" + name + ".js", [name + ".js", "text/javascript"]]),
]);

// Only this fixed list of public app assets can be installed for offline use.
// A change to any asset also updates the service worker and its cache name.
function workerScript() {
  const body = readFileSync(new URL("./phone-worker.js", import.meta.url), "utf8");
  const hash = createHash("sha256").update(body);
  for (const [route, [file]] of files) hash.update(route).update(readFileSync(new URL(file, import.meta.url)));
  const name = "prompt-keeper-phone-" + files.size + "-" + hash.digest("hex");
  return "const CACHE = " + JSON.stringify(name) + ", ASSETS = " + JSON.stringify([...files.keys()]) + ";\n" + body;
}

function policy(input, rows) {
  if (typeof input?.edit !== "boolean" || !["regular", "selected"].includes(input.mode)) return null;
  if (input.offline !== undefined && typeof input.offline !== "boolean") return null;
  const offline = input.offline === true;
  if (input.mode === "regular") return { edit: input.edit, offline, ids: null };
  if (!Array.isArray(input.ids) || input.ids.length > 5000 ||
      !input.ids.every(id => typeof id === "string" && id.length && id.length <= 120)) return null;
  const wanted = new Set(input.ids);
  const ids = new Set();
  for (const p of rows()) if (wanted.has(p.id) && !p.deletedAt && !isCommand(p)) ids.add(p.id);
  if (ids.size !== wanted.size || (!ids.size && !input.edit)) return null;
  return { edit: input.edit, offline, ids };
}

function allowed(p, scope) {
  return p && !p.deletedAt && !isCommand(p) && (!scope.ids || scope.ids.has(p.id));
}

// Construct phone responses from a small allowlist. Even the history and notes
// of a visible prompt remain on the computer.
function summary(p) {
  return { id: p.id, title: p.title, collection: p.collection, color: cleanColor(p.color), favorite: !!p.favorite };
}
function detail(p) {
  const item = { ...summary(p), content: p.content };
  return { ...item, version: digest(item) };
}

function access(s, input, now) {
  if (!s.device && input?.action === "enroll" && s.attempts > 0) {
    s.attempts--;
    const key = browserKey(input.publicKey);
    if (!key || typeof input.code !== "string" || (input.code !== s.pin && !matches(input.code, s.secret))) return null;
    s.pin = s.secret = null;
    s.device = { key, id: random(), token: random(), grant: randomUUID(), challenges: new Map() };
    s.until = now + s.days * 24 * 60 * minute;
    return { access: s.device.token, id: s.device.id };
  }
  const d = s.device;
  if (!d || !matches(input?.id, d.id)) return null;
  if (input.action === "challenge") {
    if (d.challenges.size >= 8) d.challenges.delete(d.challenges.keys().next().value);
    const nonce = random();
    d.challenges.set(nonce, now + minute);
    return { nonce };
  }
  if (input.action === "resume" && d.challenges.get(input.nonce) > now) {
    d.challenges.delete(input.nonce);
    if (signedChallenge(d.key, input.nonce, input.signature)) return { access: d.token };
  }
  return null;
}

function send(res, code, value) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

export function createPhoneBridge({ library, securityHeaders, readBody,
  inspect = inspectNetwork, publish = servePrivately, now = Date.now }) {
  let current;
  function stop(session = current) {
    if (!session || current !== session) return;
    current = null;
    clearTimeout(session.timer);
    session.controller.abort();
    session.server?.close();
    session.server?.closeAllConnections();
  }
  function valid(s) {
    if (!s || s !== current) return false;
    if (s.until <= now()) { stop(s); return false; }
    return true;
  }
  function arm(s) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => stop(s), Math.max(0, s.until - now()));
    s.timer.unref();
  }
  function status() {
    const s = current;
    if (!valid(s)) return { state: "off" };
    if (!s.ready) return { state: "starting" };
    const { edit, offline, ids } = s.scope;
    return { state: s.device ? "paired" : "pairing", session: s.id, until: s.until, days: s.days,
      origin: "https://" + s.endpoint.host, edit, offline, mode: ids ? "selected" : "regular", ids: ids ? [...ids] : [] };
  }
  function code(s) {
    s.id = randomUUID();
    s.device = null;
    s.creates = new Map();
    s.attempts = 5;
    s.pin = String(randomInt(100_000_000)).padStart(8, "0");
    s.secret = random();
    s.until = now() + 5 * minute;
    arm(s);
    return { ...status(), pin: s.pin, secret: s.secret };
  }
  async function control(input) {
    if (input?.action === "stop") { stop(); return status(); }
    if (input?.action === "check") {
      const { problem } = await inspect();
      return { ...status(), problem };
    }
    if (input?.action === "replace" || input?.action === "update") {
      if (!valid(current) || !current.ready || input.session !== current.id) return { problem: "changed" };
      if (input.action === "replace") return code(current);
      const scope = policy(input, library.index);
      if (!scope) return { problem: "selection" };
      if (!scope.offline && current.device) current.device.grant = randomUUID();
      current.scope = scope;
      current.id = randomUUID();
      return status();
    }
    if (input?.action !== "start" || valid(current)) return { problem: "changed" };
    const { days = 1 } = input;
    const scope = policy(input, library.index);
    if (!scope || ![1, 7].includes(days)) return { problem: "selection" };
    const s = current = { scope, days, controller: new AbortController(), until: now() + minute };
    try {
      const endpoint = s.endpoint = await inspect();
      if (endpoint.problem) { stop(s); return { problem: endpoint.problem }; }
      if (!valid(s)) return { problem: "changed" };
      const server = s.server = createServer((req, res) => handle(s, req, res));
      server.requestTimeout = 15_000;
      server.headersTimeout = 10_000;
      server.maxConnections = 32;
      server.listen(0, "127.0.0.1");
      await once(server, "listening", { signal: s.controller.signal });
      await publish(endpoint, server.address().port, s.controller.signal, () => stop(s));
      if (!valid(s)) return { problem: "changed" };
      s.ready = true;
      return code(s);
    } catch {
      stop(s);
      return { problem: "unavailable" };
    }
  }
  async function handle(s, req, res) {
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
    try {
      if (!valid(s) || !s.ready || !trustedRequest(req, s.endpoint)) return send(res, 403, {});
      const route = req.url;
      if (req.method === "GET" && /^\/phone-worker\.js(?:\?install=[0-9a-f-]{36})?$/.test(route)) {
        const script = workerScript();
        res.writeHead(200, { "Content-Type": "text/javascript" });
        return res.end(script);
      }
      if (req.method === "GET" && files.has(route)) {
        const [file, mime] = files.get(route);
        const bytes = readFileSync(new URL(file, import.meta.url));
        res.writeHead(200, { "Content-Type": mime, "X-Prompt-Keeper-Asset": "phone" });
        return res.end(bytes);
      }
      if (req.method !== "POST" || !["/api/access", "/api/library", "/api/offline", "/api/prompt", "/api/save", "/api/disconnect"].includes(route))
        return send(res, 404, {});
      if (req.headers["content-type"] !== "application/json") return send(res, 415, {});
      const input = JSON.parse(await readBody(req, route === "/api/save" ? 1_250_000 : 2048));
      // Recheck after the async read. A replacement, expiry or shutdown wins over an in-flight save.
      if (!valid(s)) return;
      if (route === "/api/access") {
        const result = access(s, input, now());
        if (result) arm(s);
        else if (!s.device && !s.attempts) res.once("finish", () => stop(s));
        return send(res, result ? 200 : 401, result || {});
      }
      if (!matches(req.headers["x-prompt-keeper-access"], s.device?.token)) return send(res, 401, {});
      if (route === "/api/disconnect") {
        res.once("finish", () => stop(s));
        return send(res, 200, {});
      }
      if (route === "/api/library" || route === "/api/offline") {
        const copy = route === "/api/offline";
        if (copy && !s.scope.offline) return send(res, 403, {});
        const revision = digest([s.id, library.revision(), library.agentMode()]);
        if (copy && input?.revision !== revision) return send(res, 409, {});
        if (!copy && input?.revision === revision) return send(res, 200, { unchanged: true });
        const prompts = [];
        let size = 0;
        for (const p of library.index()) {
          if (!allowed(p, s.scope)) continue;
          if (copy) {
            const item = detail(p);
            size += Buffer.byteLength(JSON.stringify(item));
            if (size > 8_000_000) return send(res, 413, {});
            prompts.push(item);
          } else prompts.push({ ...summary(p), excerpt: p.content.slice(0, 140) });
        }
        const data = { prompts, revision, release: library.release, until: s.until,
          offlineGrant: s.scope.offline ? s.device.grant : null };
        if (copy) return send(res, 200, data);
        return send(res, 200, { ...data, edit: s.scope.edit, agentVisible: library.agentMode() === "regular" });
      }
      const save = route === "/api/save";
      if (save && !s.scope.edit) return send(res, 403, {});
      const create = save && input?.id === null;
      if (!create && !(typeof input?.id === "string" && input.id && input.id.length <= 120)) return send(res, 400, {});
      const id = create ? "prompt-" + randomUUID() : input.id;
      const { store, revision } = library.read([id]);
      const previous = store.prompts[0];
      if (!create && !allowed(previous, s.scope)) return send(res, 404, {});
      if (!save) return send(res, 200, detail(previous));
      if (!create && input.version !== detail(previous).version) return send(res, 409, {});
      const { title, content, color, favorite } = input;
      if (typeof title !== "string" || !title.trim() || title.length > 180 ||
          typeof content !== "string" || !content.trim() || content.length > 200_000 ||
          typeof favorite !== "boolean" || cleanColor(color) !== color) return send(res, 422, {});
      // A lost response must not create a second copy on retry.
      if (create) {
        if (typeof input.requestId !== "string" || !/^[0-9a-f-]{36}$/.test(input.requestId)) return send(res, 400, {});
        const record = s.creates.get(input.requestId);
        if (record) {
          const saved = library.read([record.id]).store.prompts[0];
          if (!allowed(saved, s.scope)) return send(res, 404, {});
          if (record.hash !== digest([title, content, color, favorite]) || detail(saved).version !== record.version)
            return send(res, 409, {});
          return send(res, 200, detail(saved));
        }
        if (s.creates.size >= 5000) return send(res, 422, {});
      }
      const next = { ...(previous || { id, collection: "General" }), title, content, color, favorite };
      const saved = library.write({ changes: [next] }, revision, true).changes[0];
      if (create) {
        if (s.scope.ids) {
          s.scope.ids.add(id);
          s.id = randomUUID();
        }
        s.creates.set(input.requestId, { id, hash: digest([title, content, color, favorite]), version: detail(saved).version });
      }
      return send(res, 200, detail(saved));
    } catch (err) {
      const status = err instanceof SyntaxError ? 400 : [409, 413, 422].includes(err.status) ? err.status : 500;
      send(res, status, {});
    }
  }
  return { control, status, stop };
}
