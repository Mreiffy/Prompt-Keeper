import { execFile, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: "1" } };

// Only installed executables, fixed CLI arguments and a server-chosen loopback
// port. Never run a shell, change VPN preferences or use a persistent Serve rule.
function executable() {
  const candidates = process.platform === "win32"
    ? [path.join(process.env.ProgramFiles || "C:\\Program Files", "Tailscale", "tailscale.exe")]
    : ["/Applications/Tailscale.app/Contents/MacOS/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
       "/usr/bin/tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/snap/bin/tailscale"];
  for (const file of candidates) {
    try { accessSync(file, constants.X_OK); return file; } catch {}
  }
}

export function privateEndpoint(status, config) {
  if (status?.BackendState !== "Running" || !status.Self?.DNSName) return { problem: "offline" };
  const login = status.User?.[status.Self.UserID]?.LoginName;
  const name = status.Self.DNSName.toLowerCase().replace(/\.$/, "");
  if (!/^[\x21-\x7e]+$/.test(login || "") || status.Self.Tags?.length) return { problem: "account" };
  if (!/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name) ||
      !status.CertDomains?.some(s => s.toLowerCase().replace(/\.$/, "") === name)) return { problem: "https" };
  const rules = [config, ...Object.values(config?.Foreground || {})];
  for (const port of [8443, 9443]) {
    const host = name + ":" + port;
    if (rules.some(rule => rule?.TCP?.[port] || rule?.Web?.[host] || rule?.AllowFunnel?.[host])) continue;
    return { port, host, login };
  }
  return { problem: "busy" };
}

export async function inspectNetwork() {
  const file = executable();
  if (!file) return { problem: "missing" };
  const json = async args => JSON.parse((await run(file, args, { ...options, timeout: 4000, maxBuffer: 4_000_000 })).stdout);
  try {
    const status = await json(["status", "--json"]);
    if (status?.BackendState !== "Running") return { problem: "offline" };
    return { file, ...privateEndpoint(status, await json(["serve", "status", "--json"])) };
  } catch { return { problem: "unavailable" }; }
}

export function servePrivately({ file, port, host }, localPort, signal, onExit) {
  const target = "http://127.0.0.1:" + localPort;
  return new Promise((resolve, reject) => {
    const child = spawn(file, ["serve", "--https=" + port, target],
      { ...options, stdio: ["ignore", "pipe", "ignore"], signal });
    const timer = setTimeout(() => reject(new Error("Serve timed out")), 12_000);
    let output = "";
    child.stdout.on("data", chunk => {
      output = (output + chunk).slice(-4096);
      if (output.includes("Available within your tailnet:") &&
          output.includes("https://" + host + "/") && output.includes(target)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("error", () => reject(new Error("Serve unavailable")));
    child.once("close", () => {
      clearTimeout(timer);
      reject(new Error("Serve stopped"));
      onExit();
    });
  });
}

export function trustedRequest(req, { host, login }) {
  const h = req.headers;
  return h.host === host && h["x-forwarded-host"] === host && h["x-forwarded-proto"] === "https" &&
    h["tailscale-user-login"] === login && !Object.hasOwn(h, "tailscale-funnel-request") &&
    (!h.origin || h.origin === "https://" + host) &&
    (req.method === "GET" || (h.origin === "https://" + host && (!h["sec-fetch-site"] || h["sec-fetch-site"] === "same-origin")));
}
