import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import path from "node:path";
import { appDirectory, localFetch, mutationHeaders, startTestServer } from "./helpers.mjs";

export const host = "keeper.test.invalid:8443";
export const origin = "https://" + host;
const login = "owner@example.invalid";

// Use the shipping asset manifest with a substitute for the CLI only. The real
// origin checks, browser credentials, HTTP listeners and SQLite writes run as built.
export async function startPhoneServer(options = {}) {
  const app = await startTestServer({ tools: false, ...options, prepareApp: async directory => {
    const root = path.join(directory, "bundle");
    const manifest = await readFile(path.join(appDirectory, "desktop/web-files.txt"), "utf8");
    for (const file of manifest.trim().split(/\r?\n/)) {
      const target = path.join(root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(appDirectory, file), target);
    }
    await copyFile(path.join(root, "phone-network.mjs"), path.join(root, "real-network.mjs"));
    await writeFile(path.join(root, "phone-network.mjs"), `
      import { writeFileSync } from "node:fs";
      export { trustedRequest } from "./real-network.mjs";
      export const inspectNetwork = async () => ({ host: "${host}", login: "${login}" });
      export async function servePrivately(endpoint, port, signal) {
        writeFileSync(new URL("./test-port", import.meta.url), String(port));
      }
    `);
    return root;
  }});
  const headers = mutationHeaders(await app.state());
  return Object.assign(app, {
    async control(data) {
      const req = data ? { method: "POST", headers, body: JSON.stringify(data) } : {};
      const res = await localFetch(app.base + "/api/phone", req);
      if (!res.ok) throw new Error("Desktop control returned " + res.status);
      return res.json();
    },
    async phone(url, body, extra = {}) {
      const port = Number(await readFile(path.join(app.directory, "bundle", "test-port"), "utf8"));
      return new Promise((resolve, reject) => {
        const headers = { host, "x-forwarded-proto": "https", "x-forwarded-host": host, "tailscale-user-login": login };
        if (body != null) Object.assign(headers, { origin, "content-type": "application/json" });
        const call = request({ hostname: "127.0.0.1", port, path: url, method: body == null ? "GET" : "POST",
          headers: { ...headers, ...extra }, agent: false }, res => {
          const chunks = [];
          res.on("data", chunk => chunks.push(chunk));
          res.on("end", () => {
            const bytes = Buffer.concat(chunks);
            resolve({ status: res.statusCode, headers: res.headers, body: bytes, json: () => JSON.parse(bytes.toString()) });
          });
        });
        call.on("error", reject);
        call.end(body == null ? null : typeof body === "string" ? body : JSON.stringify(body));
      });
    },
  });
}

export async function routePhone(page, app) {
  await page.route(origin + "/**", async route => {
    const req = route.request(), url = new URL(req.url());
    const h = req.headers();
    const extra = {};
    for (const key of ["origin", "sec-fetch-site", "x-prompt-keeper-access", "content-type"]) {
      if (h[key]) extra[key] = h[key];
    }
    try {
      const { status, headers, body } = await app.phone(url.pathname + url.search, req.postData(), extra);
      await route.fulfill({ status, headers, body });
    } catch { await route.abort(); }
  });
}

// Unlike page.route(), a real loopback origin also handles the worker's own
// requests. No Tailscale login, external traffic or persistent browser needed.
export async function phoneOrigin(app, { observe, fail } = {}) {
  const proxy = createServer(async (req, res) => {
    try {
      if (fail?.(req.url)) { res.writeHead(503); return res.end(); }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks).toString() : undefined;
      observe?.(req.url, body);
      const headers = {};
      for (const key of ["origin", "sec-fetch-site", "x-prompt-keeper-access", "content-type"]) {
        if (req.headers[key]) headers[key] = req.headers[key];
      }
      if (headers.origin === base) headers.origin = origin;
      const result = await app.phone(req.url, body, headers);
      res.writeHead(result.status, result.headers);
      res.end(result.body);
    } catch { res.destroy(); }
  });
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  const base = "http://localhost:" + proxy.address().port;
  return { base, close: () => { proxy.closeAllConnections(); proxy.close(); } };
}
