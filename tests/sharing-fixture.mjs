import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import service from "../sharing/service.mjs";

// Exercise the deployed Worker's SQL against SQLite, including D1's atomic batches.
export async function startSharingFixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(readFileSync(new URL("../sharing/0001_banks.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../sharing/0002_pause.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../sharing/0003_roles.sql", import.meta.url), "utf8"));
  function statement(query, args = []) {
    const stmt = sql.prepare(query);
    return {
      bind: (...values) => statement(query, values),
      first: () => stmt.get(...args) || null,
      run() {
        const results = stmt.all(...args);
        return { results, meta: { changes: sql.prepare("SELECT changes() n").get().n } };
      }
    };
  }
  const db = {
    prepare: statement,
    batch(list) {
      sql.exec("BEGIN");
      try {
        const results = list.map((s) => s.run());
        sql.exec("COMMIT");
        return results;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    }
  };
  const env = { DB: db, SHARING_ENABLED: "1" };
  let online = true;
  const server = createServer(async (req, res) => {
    if (!online) { res.writeHead(503); res.end(); return; }
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const request = new Request(origin + req.url, {
      method: req.method,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined
    });
    const response = await service.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    origin,
    env,
    setOnline(value) { online = value; },
    sql,
    async code(identity, name = identity) {
      // Only the test harness supplies a hosting identity. The production worker runs behind Sites sign-in.
      const request = new Request(origin + "/connect", {
        method: "POST",
        headers: { origin, "oai-authenticated-user-id": identity },
        body: new URLSearchParams({ name })
      });
      const page = await service.fetch(request, env);
      const html = await page.text();
      if (page.status !== 200) throw new Error("Connection failed: " + html);
      return /<code>(PKD-[a-f0-9]+)<\/code>/.exec(html)[1];
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      sql.close();
    }
  };
}
