// The hosting platform authenticates visitors on /connect. Desktop requests use
// separately revocable device credentials and never receive a browser session.
const DAY = 86400000;
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function required(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Problem(422, "Check the " + label + ".");
  return value;
}
function id(value) {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/.test(value))
    throw new Problem(422, "Invalid selection.");
  return value;
}
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
function newCode(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function escape(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}
function page(content) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Connect · Prompt Keeper</title><style>
  :root{color-scheme:light dark;font:100%/1.55 system-ui,sans-serif}body{margin:0;min-height:100svh;display:grid;place-items:center;background:Canvas;color:CanvasText}main{width:min(30rem,calc(100% - 3rem));padding:2rem 0}header{font-weight:650}h1{font-size:2rem;line-height:1.15;margin:2rem 0 1rem}label{display:block;font-weight:600;margin-top:1.4rem}input{font:inherit;padding:.6rem;border:1px solid GrayText;border-radius:.45rem;box-sizing:border-box;width:100%}button,.action{margin-top:1rem;display:inline-block;background:#175bb5;color:white;border:0;border-radius:.45rem;padding:.65rem 1rem;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}code{display:block;overflow-wrap:anywhere;user-select:all;font-size:1.02rem;padding:.85rem;border:1px solid GrayText;border-radius:.45rem}a{color:LinkText}details{margin-top:2rem;padding-top:1rem;border-top:1px solid GrayText}summary{cursor:pointer}</style>
  <main><header>Prompt Keeper</header>${content}</main></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff"
      }
    }
  );
}
const sharingOff = "<h1>Sharing is turned off</h1><p>Your personal Prompt Keeper library is still available on your computer.</p>";
async function connect(request, db, enabled) {
  const user = request.headers.get("oai-authenticated-user-id");
  if (!user && !enabled) return page(sharingOff + '<a href="/signin-with-chatgpt?returnTo=%2Fconnect">Sign in to manage connected computers</a>');
  if (!user)
    return page(
      '<h1>Connect shared banks</h1><p>Sign in to connect this computer and share prompts with people you invite.</p><a class="action" href="/signin-with-chatgpt?returnTo=%2Fconnect" target="_top">Sign in with ChatGPT</a>'
    );
  const userId = await digest("prompt-keeper-profile:" + user);
  if (request.method === "GET") {
    const profile = await db.prepare("SELECT name FROM profiles WHERE id=?").bind(userId).first();
    const devices = profile
      ? '<details><summary>Manage connected computers</summary><p>Disconnect every computer using this account. Your banks and memberships will stay here.</p><form method="post" action="/connect"><button name="action" value="disconnect-all">Disconnect all my computers</button></form></details>'
      : "";
    if (!enabled) return page(sharingOff + devices);
    return page(
      `<h1>Connect this computer</h1><p>Your teammates will see the name you choose. Get a one-time code, then paste it into Shared banks in Prompt Keeper.</p><form method="post" action="/connect"><label for="name">Your display name</label><input id="name" name="name" required maxlength="60" autocomplete="nickname" value="${escape(profile?.name || "")}"><button>Get connection code</button></form>${devices}`
    );
  }
  if (request.method !== "POST" || request.headers.get("origin") !== new URL(request.url).origin)
    throw new Problem(403, "Open the connection page to continue.");
  if ((request.headers.get("content-length") || 0) > 2048) throw new Problem(413, "Name too long.");
  const values = new URLSearchParams(await readText(request, 2048));
  if (values.get("action") === "disconnect-all") {
    await db.batch([
      db.prepare("DELETE FROM devices WHERE user_id=?").bind(userId),
      db.prepare("UPDATE profiles SET pair_hash=NULL,pair_until=0 WHERE id=?").bind(userId)
    ]);
    return page(
      '<h1>Computers disconnected</h1><p>All device credentials and unused connection codes for your account have been revoked.</p><a href="/connect">Connect a computer</a>'
    );
  }
  if (!enabled) throw new Problem(503, "The sharing service is turned off.");
  const name = required(values.get("name"), 60, "display name").trim();
  const code = newCode("PKD-");
  await db
    .prepare(
      "INSERT INTO profiles (id,name,pair_hash,pair_until) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,pair_hash=excluded.pair_hash,pair_until=excluded.pair_until"
    )
    .bind(userId, name, await digest(code), Date.now() + 600000)
    .run();
  return page(
    `<h1>Enter your connection code</h1><p>Open <strong>Shared banks</strong> in Prompt Keeper on your computer and paste this code. It expires in ten minutes.</p><code>${code}</code><p>Keep this code to yourself. Create invitations for teammates inside the app.</p>`
  );
}
async function readText(request, limit) {
  if (Number(request.headers.get("content-length")) > limit) throw new Problem(413, "Request too large.");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "",
    size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Problem(413, "Request too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
}
async function api(request, db) {
  if (request.method !== "POST") throw new Problem(405, "Use the Prompt Keeper app.");
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("authorization") || "");
  if (!bearer) throw new Problem(401, "Connect this computer to shared banks.");
  const key = await digest(bearer[1]);
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const device = () => q(
    "SELECT p.id,p.name FROM devices d JOIN profiles p ON p.id=d.user_id WHERE d.token_hash=? AND d.expires>?",
    key,
    Date.now()
  ).first();
  const enrolled = await device();
  const input = await readText(request, enrolled ? 420000 : 512);
  let d;
  try {
    d = JSON.parse(input);
  } catch {
    throw new Problem(400, "Invalid sharing request.");
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new Problem(400, "Invalid sharing request.");
  // Recheck after the upload, so a disconnect or expiry during it takes effect.
  const me = enrolled && await device();
  const now = Date.now();
  if (d.action === "pair") {
    if (me) return { connected: true };
    const hash = await digest(required(d.code, 60, "connection code").trim());
    const results = await db.batch([
      q("DELETE FROM devices WHERE expires<=? AND token_hash=?", now, key),
      q(
        "INSERT INTO devices(token_hash,user_id,expires) SELECT ?,id,? FROM profiles WHERE pair_hash=? AND pair_until>? ON CONFLICT DO NOTHING",
        key,
        now + 90 * DAY,
        hash,
        now
      ),
      q("UPDATE profiles SET pair_hash=NULL,pair_until=0 WHERE pair_hash=? AND pair_until>?", hash, now)
    ]);
    if (!results[1].meta.changes)
      throw new Problem(403, "That connection code expired or was already used. Get a new code.");
    return { connected: true };
  }
  if (!me) throw new Problem(401, "Connect this computer to shared banks.");
  const u = me.id;
  if (d.action === "disconnect") {
    await q("DELETE FROM devices WHERE token_hash=?", key).run();
    return {};
  }
  if (d.action === "home") {
    const [banks, friends, incoming, outgoing] = await db.batch([
      q(
        "SELECT b.id,b.name,b.owner,b.paused,m.role,(SELECT count(*) FROM members x WHERE x.bank=b.id) people FROM banks b JOIN members m ON m.bank=b.id WHERE m.user_id=? ORDER BY b.name COLLATE NOCASE",
        u
      ),
      q(
        "SELECT p.id,p.name FROM friends f JOIN profiles p ON p.id=CASE WHEN f.a=? THEN f.b ELSE f.a END WHERE f.a=? OR f.b=? ORDER BY p.name COLLATE NOCASE",
        u,
        u,
        u
      ),
      q(
        "SELECT i.id,i.role,b.name bank,p.name sender FROM invites i JOIN profiles p ON p.id=i.issuer JOIN banks b ON b.id=i.bank WHERE i.target=? AND i.expires>? ORDER BY i.expires DESC",
        u,
        now
      ),
      q(
        "SELECT i.id,i.role,i.bank,i.target recipientId,p.name recipient FROM invites i LEFT JOIN profiles p ON p.id=i.target WHERE i.issuer=? AND i.expires>? ORDER BY i.expires DESC",
        u,
        now
      )
    ]);
    return {
      me,
      banks: banks.results,
      friends: friends.results,
      incoming: incoming.results,
      outgoing: outgoing.results
    };
  }
  if (d.action === "createBank") {
    const bank = id(d.id),
      name = required(d.name, 80, "bank name").trim();
    const results = await db.batch([
      q(
        "INSERT INTO banks(id,name,owner) SELECT ?,?,? WHERE (SELECT count(*) FROM banks WHERE owner=?)<100 ON CONFLICT DO NOTHING",
        bank,
        name,
        u,
        u
      ),
      q("INSERT OR IGNORE INTO members(bank,user_id) SELECT id,owner FROM banks WHERE id=? AND owner=?", bank, u)
    ]);
    if (
      !results[0].meta.changes &&
      !(await q("SELECT id FROM banks WHERE id=? AND owner=? AND name=?", bank, u, name).first())
    )
      throw new Problem(409, "Could not create another bank.");
    return { id: bank };
  }
  if (d.action === "accept") {
    const code = typeof d.code === "string" ? d.code.trim() : "";
    const clause =
      " FROM invites WHERE expires>? AND issuer<>? AND ((secret=? AND target IS NULL) OR (id=? AND target=?)) AND (bank IS NULL OR EXISTS (SELECT 1 FROM banks WHERE banks.id=invites.bank AND paused=0))";
    const args = [now, u, await digest(code), d.invite || "", u];
    const result = await db.batch([
      q("INSERT OR IGNORE INTO friends SELECT min(issuer,?),max(issuer,?)" + clause, u, u, ...args),
      q("INSERT OR IGNORE INTO members(bank,user_id,role) SELECT bank,?,role" + clause + " AND bank IS NOT NULL", u, ...args),
      q("DELETE" + clause + " RETURNING bank", ...args)
    ]);
    if (!result[2].results.length)
      throw new Problem(404, "This invitation has expired, was canceled, or was already used.");
    return { bank: result[2].results[0].bank };
  }
  if (d.action === "dismiss") {
    await q("DELETE FROM invites WHERE id=? AND (issuer=? OR target=?)", id(d.invite), u, u).run();
    return {};
  }
  if (d.action === "removeFriend") {
    const friend = required(d.person, 64, "person");
    await db.batch([
      q("DELETE FROM friends WHERE a=min(?,?) AND b=max(?,?)", u, friend, u, friend),
      q("DELETE FROM invites WHERE (issuer=? AND target=?) OR (issuer=? AND target=?)", u, friend, friend, u)
    ]);
    return {};
  }
  let bank;
  if (d.bank) {
    bank = await q(
      "SELECT b.id,b.name,b.owner,b.paused,m.role FROM banks b JOIN members m ON m.bank=b.id WHERE b.id=? AND m.user_id=?",
      id(d.bank),
      u
    ).first();
    if (!bank) throw new Problem(404, "You no longer have access to this bank.");
    if (bank.paused && bank.owner !== u && d.action !== "leave")
      throw new Problem(423, "The owner paused sharing for this bank.");
  }
  if (d.action === "invite" || d.action === "setRole") {
    if (d.role !== "editor" && d.role !== "viewer" && !(d.action === "invite" && d.role === undefined))
      throw new Problem(422, "Choose Editor or Viewer.");
  }
  if (d.action === "invite") {
    if (bank && bank.owner !== u) throw new Problem(403, "Only the bank owner can invite people.");
    if (bank?.paused) throw new Problem(423, "Resume sharing before inviting anyone.");
    if (d.person) {
      const person = required(d.person, 64, "person");
      if (
        !bank ||
        !(await q("SELECT 1 FROM friends WHERE a=min(?,?) AND b=max(?,?)", u, person, u, person).first())
      )
        throw new Problem(422, "Choose someone from People.");
      if (await q("SELECT 1 FROM members WHERE bank=? AND user_id=?", bank.id, person).first())
        throw new Problem(409, "This person already belongs to the bank.");
    }
    const code = d.person ? null : newCode("PKI-");
    const result = await db.batch([
      q("DELETE FROM invites WHERE issuer=? AND expires<=?", u, now),
      q(
        "INSERT INTO invites(id,secret,issuer,target,bank,expires,role) SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM invites WHERE issuer=?)<100 AND (? IS NULL OR EXISTS (SELECT 1 FROM banks WHERE id=? AND owner=? AND paused=0)) AND (? IS NULL OR EXISTS (SELECT 1 FROM friends WHERE a=min(?,?) AND b=max(?,?))) ON CONFLICT DO NOTHING",
        crypto.randomUUID(),
        code ? await digest(code) : null,
        u,
        d.person || null,
        bank?.id || null,
        now + 7 * DAY,
        d.role ?? "editor",
        u,
        bank?.id || null,
        bank?.id || null, u,
        d.person || null, u, d.person || null, u, d.person || null
      )
    ]);
    if (!result[1].meta.changes)
      throw new Problem(409, "An invitation is already pending, or you have reached the invitation limit.");
    return { code };
  }
  if (!bank) throw new Problem(422, "Choose a shared bank.");
  const access = "EXISTS (SELECT 1 FROM members access JOIN banks b ON b.id=access.bank WHERE access.bank=? AND access.user_id=? AND (b.paused=0 OR b.owner=access.user_id)";
  const isMember = access + ")";
  const canEdit = access + " AND (access.role='editor' OR b.owner=access.user_id))";
  if (bank.role === "viewer" && bank.owner !== u && ["savePrompt", "removePrompt"].includes(d.action))
    throw new Problem(403, "You have view-only access. Save a personal copy to make changes.");
  if (d.action === "bank") {
    const [members, prompts] = await db.batch([
      q(
        "SELECT p.id,p.name,m.role FROM members m JOIN profiles p ON p.id=m.user_id WHERE m.bank=? AND " +
          isMember +
          " ORDER BY p.name COLLATE NOCASE",
        bank.id,
        bank.id,
        u
      ),
      q(
        "SELECT id,title,kind,revision,updated FROM prompts WHERE bank=? AND " +
          isMember +
          " ORDER BY updated DESC,title",
        bank.id,
        bank.id,
        u
      )
    ]);
    return { bank, members: members.results, prompts: prompts.results };
  }
  if (d.action === "prompt") {
    const item = await q(
      "SELECT id,title,content,kind,revision FROM prompts WHERE id=? AND bank=? AND " + isMember,
      id(d.id),
      bank.id,
      bank.id,
      u
    ).first();
    if (!item) throw new Problem(404, "This shared prompt is no longer available.");
    return { ...item, role: bank.role };
  }
  if (d.action === "savePrompt") {
    const pid = id(d.id),
      title = required(d.title, 180, "prompt title").trim(),
      content = required(d.content, 100000, "prompt text");
    const kind = d.kind === "command" ? "command" : "prompt";
    let result;
    if (d.revision === 0) {
      result = await q(
        "INSERT INTO prompts(id,bank,title,content,kind,edited_by,updated) SELECT ?,?,?,?,?,?,? WHERE " +
          canEdit +
          " AND (SELECT count(*) FROM prompts WHERE bank=?)<500 ON CONFLICT DO NOTHING",
        pid,
        bank.id,
        title,
        content,
        kind,
        u,
        now,
        bank.id,
        u,
        bank.id
      ).run();
    } else {
      if (!Number.isSafeInteger(d.revision) || d.revision < 1)
        throw new Problem(422, "Refresh this prompt before editing.");
      result = await q(
        "UPDATE prompts SET title=?,content=?,kind=?,revision=revision+1,edited_by=?,updated=? WHERE id=? AND bank=? AND revision=? AND " +
          canEdit,
        title,
        content,
        kind,
        u,
        now,
        pid,
        bank.id,
        d.revision,
        bank.id,
        u
      ).run();
    }
    if (!result.meta.changes) {
      const saved = await q(
        "SELECT revision,title,content,kind FROM prompts WHERE id=? AND bank=? AND " + isMember,
        pid,
        bank.id,
        bank.id,
        u
      ).first();
      if (
        saved &&
        saved.revision === d.revision + 1 &&
        saved.title === title &&
        saved.content === content &&
        saved.kind === kind
      )
        return { id: pid };
      throw new Problem(
        409,
        d.revision
          ? "Someone changed or removed this prompt. Your draft is still here."
          : "Could not add the prompt. Refresh the bank and try again."
      );
    }
    return { id: pid };
  }
  if (d.action === "removePrompt") {
    const result = await q(
      "DELETE FROM prompts WHERE id=? AND bank=? AND revision=? AND " + canEdit,
      id(d.id),
      bank.id,
      d.revision,
      bank.id,
      u
    ).run();
    if (!result.meta.changes) throw new Problem(409, "This prompt changed. Refresh it before removing it.");
    return {};
  }
  if (d.action === "leave" && bank.owner !== u) {
    await q("DELETE FROM members WHERE bank=? AND user_id=?", bank.id, u).run();
    return {};
  }
  if (bank.owner !== u) throw new Problem(403, "Only the bank owner can do that.");
  if (d.action === "setRole") {
    const person = required(d.person, 64, "member");
    if (person === u) throw new Problem(422, "The owner must keep full access.");
    const result = await q(
      "UPDATE members SET role=? WHERE bank=? AND user_id=? AND EXISTS (SELECT 1 FROM banks WHERE id=? AND owner=?)",
      d.role, bank.id, person, bank.id, u
    ).run();
    if (!result.meta.changes) throw new Problem(404, "This person no longer belongs to the bank.");
    return {};
  }
  if (d.action === "setPaused" && typeof d.paused === "boolean") {
    const changes = [q("UPDATE banks SET paused=? WHERE id=? AND owner=?", Number(d.paused), bank.id, u)];
    if (d.paused) changes.push(q("DELETE FROM invites WHERE bank=? AND EXISTS (SELECT 1 FROM banks WHERE id=? AND owner=?)", bank.id, bank.id, u));
    await db.batch(changes);
    return {};
  }
  if (d.action === "removeMember" && d.person !== u) {
    await db.batch([
      q("DELETE FROM members WHERE bank=? AND user_id=? AND EXISTS (SELECT 1 FROM banks WHERE id=? AND owner=?)", bank.id, d.person, bank.id, u),
      q("DELETE FROM invites WHERE bank=? AND target=? AND EXISTS (SELECT 1 FROM banks WHERE id=? AND owner=?)", bank.id, d.person, bank.id, u)
    ]);
    return {};
  }
  if (d.action === "deleteBank") {
    await q("DELETE FROM banks WHERE id=? AND owner=?", bank.id, u).run();
    return {};
  }
  throw new Problem(422, "Unknown shared bank action.");
}
export default {
  async fetch(request, env) {
    try {
      const path = new URL(request.url).pathname;
      const enabled = env.SHARING_ENABLED === "1";
      if (path === "/health" && request.method === "GET")
        return json({ service: "prompt-keeper-banks", version: 1, release: "1.6.0", enabled });
      if (path === "/v1/device/revoke") {
        if (request.method !== "POST") throw new Problem(405, "Use the Prompt Keeper app.");
        // This digest can only delete its own device. Bank access requires the original random bearer.
        const handle = await readText(request, 64);
        if (!/^[0-9a-f]{64}$/.test(handle)) throw new Problem(400, "Invalid device.");
        await env.DB.prepare("DELETE FROM devices WHERE token_hash=?").bind(handle).run();
        return json({ revoked: true });
      }
      if (path === "/" || path === "/connect") return await connect(request, env.DB, enabled);
      if (!enabled) {
        // Older desktop releases send authenticated disconnects to /v1.
        const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("authorization") || "");
        const length = Number(request.headers.get("content-length"));
        if (path === "/v1" && request.method === "POST" && bearer && length > 0 && length <= 64) {
          const text = await readText(request, 64);
          if (text.trim() === '{"action":"disconnect"}') {
            await env.DB.prepare("DELETE FROM devices WHERE token_hash=?").bind(await digest(bearer[1])).run();
            return json({});
          }
        }
        return json({ error: "The sharing service is turned off.", code: "sharing_paused" }, 503);
      }
      if (path === "/v1") return json(await api(request, env.DB));
      return json({ error: "Page not found." }, 404);
    } catch (e) {
      return json(
        { error: e instanceof Problem ? e.message : "Shared banks are temporarily unavailable. Try again." },
        e instanceof Problem ? e.status : 500
      );
    }
  }
};
