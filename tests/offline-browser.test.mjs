import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtures, localFetch, mutationHeaders } from "./helpers.mjs";
import { phoneOrigin, startPhoneServer } from "./phone-fixture.mjs";

const { chromium } = await import(process.env.PROMPT_KEEPER_PLAYWRIGHT_MODULE || "playwright");
const prompts = [
  { ...fixtures[0], title: "Unpublished field notes", content: "Summarize {{topic}} for {{reader=writers|designers}}.", color: "blue" },
  { ...fixtures[1], color: "green" },
  { ...fixtures[1], id: "command", kind: "command", title: "Must stay on desktop" },
];
const password = "a local-only passphrase";
const submit = "#unlockForm [type=submit]";
const renew = page => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const checkText = (page, id, text) => page.waitForFunction(([id, value]) =>
  document.getElementById(id).textContent.includes(value), [id, text]);
const savedRecord = page => page.evaluate(async () => (await import("/phone-offline.js")).loadOffline());

async function setup(t, { offline = true, width = 390, height = 720, fail, delayedCapabilities, guide, standalone, retry } = {}) {
  const app = await startPhoneServer({ tools: false, prompts });
  t.after(() => app.stop());
  const calls = [];
  const proxy = await phoneOrigin(app, { observe: (url, body) => calls.push([url, body]), fail });
  t.after(() => proxy.close());
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
    permissions: ["clipboard-read", "clipboard-write"] });
  const errors = [];
  ctx.setDefaultTimeout(10000);
  ctx.on("page", page => {
    page.on("pageerror", e => errors.push(e.message));
    page.on("dialog", d => d.accept());
  });
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  const page = await ctx.newPage();
  if (standalone) await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  if (delayedCapabilities) await page.addInitScript(() => {
    PublicKeyCredential.getClientCapabilities = () => new Promise(resolve => {
      document.addEventListener("click", e => {
        if (e.target.closest("#saveOffline")) setTimeout(() => resolve({ "extension:prf": true }), 150);
      });
    });
  });
  const grant = await app.control({ action: "start", mode: "regular", days: 7, edit: true, offline });
  await page.goto(proxy.base + "/#pair=" + grant.secret);
  if (retry) {
    await page.waitForSelector("#reconnect");
    assert.ok(await page.isHidden("#preferences"));
    await page.tap("#reconnect");
  }
  await page.waitForSelector(".entry");
  await page.waitForSelector("#setupPanel");
  if (!guide) await page.tap("#done");
  return { app, calls, ctx, page, proxy, grant };
}

async function protect(page) {
  await page.tap("#settings");
  await page.tap("#saveOffline");
  // The feature check can resolve after the tap, especially on Windows.
  // Wait for the dialog before choosing either credential flow.
  await page.waitForSelector("#protection");
  if (await page.isVisible("#usePassword")) await page.tap("#usePassword");
  await page.fill("#newSecret", password);
  await page.fill("#confirmSecret", password);
}
async function save(page) {
  await protect(page);
  await page.tap("#protectForm [type=submit]");
  await page.waitForSelector("#removeOffline");
  await page.tap("#done");
}
async function unlock(page) {
  await page.fill("#unlockSecret", password);
  await page.tap(submit);
  await page.waitForSelector(".entry");
}
async function clear(page) {
  const empty = await page.evaluate(async () => {
    const { loadOffline } = await import("/phone-offline.js");
    for (let i = 0; i < 180; i++) {
      if (!await loadOffline() && !(await caches.keys()).length && !(await navigator.serviceWorker.getRegistrations()).length)
        return true;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    return false;
  });
  assert.equal(empty, true);
}

test("the Safari guide can be skipped, reopened, canceled and completed with a real offline save", async t => {
  const { app, page, calls, ctx, proxy } = await setup(t, { guide: true, width: 320, height: 568 });
  const fits = selector => page.locator(selector).evaluate(button => {
    const rect = button.getBoundingClientRect(), panel = button.closest("dialog").getBoundingClientRect();
    return rect.height >= 44 && rect.top >= panel.top && rect.bottom <= panel.bottom;
  });
  assert.ok(await fits("#continueSafari"));
  assert.match(await page.innerText("#home"), /Add to Home Screen/);
  assert.match(await page.innerText("#home"), /Replace phone/);
  await page.tap("#done");
  assert.ok(await page.isVisible(".entry"));
  await page.reload();
  await page.waitForSelector(".entry");
  assert.ok(await page.isHidden("#preferences"));
  await page.tap("#settings");
  await page.tap("#setupGuide");
  await page.tap("#continueSafari");
  await page.tap("#guideBack");
  assert.ok(await page.isVisible("#home"));
  await page.tap("#continueSafari");
  assert.match(await page.innerText("#guideHint"), /2 prompts.*expires/);
  await page.tap("#guideSave");
  await page.tap("#cancelProtect");
  assert.ok(await page.isVisible("#guideSave"));
  assert.ok(await page.isHidden("#guideTest"));
  assert.equal(await savedRecord(page), undefined);
  assert.ok(!calls.some(([url]) => ["/api/offline", "/phone-worker.js"].includes(url)));
  await page.tap("#guideSave");
  await page.waitForSelector("#protection");
  if (await page.isVisible("#usePassword")) await page.tap("#usePassword");
  await page.fill("#newSecret", password);
  await page.fill("#confirmSecret", password);
  await page.tap("#protectForm [type=submit]");
  await page.waitForSelector("#guideTest");
  assert.ok(await fits("#guideLock"));
  assert.match(await page.innerText("#guideTitle"), /copy saved/);
  assert.match(await page.innerText("#guideHint"), /2 prompts.*Saved.*Expires/);
  assert.equal((await savedRecord(page)).until, (await app.control()).until);
  assert.equal(await page.evaluate(() => document.querySelector("#preferences").scrollWidth <=
    document.querySelector("#preferences").clientWidth), true);
  await page.tap("#guideLock");
  await page.waitForSelector("#locked");
  assert.equal(await page.textContent("#guideHint"), "");
  await page.close();
  await app.control({ action: "stop" });
  proxy.close();
  const cold = await ctx.newPage();
  await cold.goto(proxy.base);
  await unlock(cold);
  assert.ok(await cold.isHidden("#preferences"));
  await cold.tap("#settings");
  await cold.tap("#setupGuide");
  assert.match(await cold.innerText("#guideTitle"), /using your offline copy/);
  assert.ok(await cold.isHidden("#guideSave"));
  assert.ok(await cold.isHidden("#guideTest"));
});

test("Home Screen setup follows desktop consent, empty selections and revocation during protection", async t => {
  const { app, page, calls } = await setup(t, { guide: true, standalone: true, offline: false });
  const update = async (offline, ids) => {
    await app.control({ action: "update", mode: "selected", ids, edit: true, offline,
      session: (await app.control()).session });
  };
  assert.ok(await page.isHidden("#home"));
  assert.ok(await page.isHidden("#guideBack"));
  assert.ok(await page.isHidden("#guideSave"));
  assert.match(await page.innerText("#guideHint"), /Save access/);
  await update(true, []);
  await page.tap("#guideCheck");
  await checkText(page, "guideHint", "at least one");
  assert.ok(await page.isHidden("#guideSave"));
  await update(true, ["two"]);
  await page.tap("#guideCheck");
  await page.waitForSelector("#guideSave");
  assert.match(await page.innerText("#guideHint"), /1 prompt /);
  await page.tap("#guideSave");
  await page.waitForSelector("#protection");
  assert.ok(await page.isHidden("#saveLocation"));
  if (await page.isVisible("#usePassword")) await page.tap("#usePassword");
  await page.fill("#newSecret", password);
  await update(false, ["two"]);
  await renew(page);
  await page.waitForSelector("#guideCheck");
  assert.match(await page.innerText("#guideChange"), /access changed/);
  assert.ok(await page.isHidden("#guideSave"));
  assert.ok(await page.isHidden("#protection"));
  assert.equal(await page.inputValue("#newSecret"), "");
  assert.equal(await savedRecord(page), undefined);
  assert.ok(!calls.some(([url]) => ["/api/offline", "/phone-worker.js"].includes(url)));
  await page.tap("#done");
  assert.ok(await page.isVisible(".entry"));
});

test("only a successful library load after enrollment opens the guide, including a retry", async t => {
  let first = true;
  const { page } = await setup(t, {
    guide: true, retry: true,
    fail: url => {
      if (url !== "/api/library" || !first) return false;
      first = false;
      return true;
    },
  });
  await page.tap("#done");
  await renew(page);
  await page.waitForSelector(".entry");
  assert.ok(await page.isHidden("#preferences"));
});

test("a cold launch without the server unlocks only the encrypted prompts, supports templates and wipes on forget", async t => {
  const { page, calls, app, ctx, proxy, grant } = await setup(t, { width: 320 });
  await protect(page);
  await page.tap("#showNew");
  assert.equal(await page.getAttribute("#newSecret", "type"), "text");
  await page.fill("#confirmSecret", "different");
  await page.tap("#protectForm [type=submit]");
  await checkText(page, "protectStatus", "match");
  assert.equal(await savedRecord(page), undefined);
  await page.fill("#confirmSecret", password);
  await page.tap("#protectForm [type=submit]");
  await page.waitForSelector("#removeOffline");
  assert.equal(await page.inputValue("#newSecret"), "");
  assert.equal(await page.getAttribute("#newSecret", "type"), "password");
  const stored = await savedRecord(page);
  assert.equal(stored.method, "password");
  assert.ok(stored.contents.ciphertext && stored.wrappedKey.ciphertext);
  const disk = await page.evaluate(async () => {
    const db = await (await import("/browser-access.js")).profileDatabase();
    const store = db.transaction("profile").objectStore("profile");
    const req = store.getAll();
    const records = await new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const [name] = await caches.keys();
    const cache = await caches.open(name);
    const urls = (await cache.keys()).map(r => r.url);
    const bodies = await Promise.all(urls.map(async url => (await cache.match(url)).text()));
    return { urls, contents: JSON.stringify([records, localStorage, sessionStorage, bodies]) };
  });
  assert.ok(disk.urls.length >= 10);
  assert.ok(disk.urls.every(u => !u.includes("/api/") && !u.includes("?") && !u.includes("#")));
  for (const value of [password, ...prompts.map(p => p.title), prompts[0].content, grant.secret, prompts[0].notes])
    assert.equal(disk.contents.includes(value), false);
  assert.equal(JSON.stringify(calls).includes(password), false);
  await page.close();
  await app.control({ action: "stop" });
  proxy.close();

  const cold = await ctx.newPage();
  await cold.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: async data => { window.shared = data; } });
  });
  await cold.goto(proxy.base);
  await cold.waitForSelector("#unlockSecret");
  assert.equal(await cold.textContent("#results"), "");
  await cold.fill("#unlockSecret", "incorrect");
  await cold.tap(submit);
  await checkText(cold, "unlockStatus", "Couldn’t unlock");
  assert.equal(await cold.inputValue("#unlockSecret"), "");
  assert.equal(await cold.textContent("#results"), "");
  await unlock(cold);
  assert.ok(await cold.isVisible("#offlineBar"));
  assert.ok(await cold.isHidden("#new"));
  assert.equal(await cold.locator(".entry").count(), 2);
  await cold.selectOption("#colors", "green");
  await cold.tap("#favorites");
  await cold.tap("#clear");
  await cold.fill("#query", "notes");
  await cold.tap(".entry");
  assert.ok(await cold.isHidden("#edit"));
  assert.ok(await cold.isDisabled("#copy"));
  await cold.fill("#fields input", "a private substitution");
  await cold.selectOption("#fields select", "designers");
  await cold.tap("#copy");
  await checkText(cold, "missing", "Copied");
  assert.equal(await cold.evaluate(() => navigator.clipboard.readText()), "Summarize a private substitution for designers.");
  await cold.tap("#share");
  assert.deepEqual(await cold.evaluate(() => window.shared), { text: "Summarize a private substitution for designers." });
  assert.deepEqual(await savedRecord(cold), stored);
  assert.equal(await cold.evaluate(() => document.documentElement.scrollWidth), 320);
  await cold.tap("#lockNow");
  await cold.waitForSelector("#locked");
  for (const id of ["results", "name", "text", "meta", "fields"]) assert.equal(await cold.textContent("#" + id), "");
  assert.equal(await cold.inputValue("#query"), "");
  await cold.tap("#eraseLocked");
  await cold.waitForSelector("#pin");
  await clear(cold);
});

test("setup is opt-in and permission changes remove a saved copy without breaking authorized live use", async t => {
  const { app, ctx, page, calls } = await setup(t, { offline: false });
  await page.tap("#settings");
  assert.ok(await page.isHidden("#saveOffline"));
  assert.equal(await savedRecord(page), undefined);
  assert.equal(calls.some(([url]) => url === "/phone-worker.js" || url === "/api/offline"), false);
  const update = async (offline, ids) => {
    await app.control({ action: "update", offline, ids, mode: "selected", edit: false, session: (await app.control()).session });
    await renew(page);
  };
  await page.tap("#done");
  await update(true, ["one", "two"]);
  await page.waitForSelector("#new", { state: "hidden" });
  await save(page);
  await update(true, ["two"]);
  await clear(page);
  assert.equal(await page.locator(".entry").count(), 1);
  assert.equal(await page.textContent(".entry strong"), prompts[1].title);
  await save(page);
  await update(false, ["two"]);
  await clear(page);
  assert.ok(await page.isVisible("#list"));
  await ctx.setOffline(true);
  await renew(page);
  await page.waitForSelector("#reconnect");
  assert.ok(await page.isHidden("#workspace"));
});

test("a saved copy can be refreshed, locks in the background, reconnects and respects replacement", async t => {
  const { app, page, ctx } = await setup(t);
  await save(page);
  const previous = await savedRecord(page);
  const state = await app.state();
  const item = state.store.prompts.find(p => p.id === "one");
  await localFetch(app.base + "/api/state", { method: "PUT", headers: mutationHeaders(state),
    body: JSON.stringify({ changes: [{ ...item, title: "Revised at the desktop" }] }) });
  await renew(page);
  await page.waitForSelector('.entry:has-text("Revised at the desktop")');
  await page.tap("#settings");
  await checkText(page, "offlineHint", "recent changes");
  await page.tap("#updateOffline");
  await checkText(page, "offlineStatus", "Saved on");
  const updated = await savedRecord(page);
  assert.equal(updated.until, previous.until);
  assert.notEqual(updated.stamp, previous.stamp);
  await page.tap("#done");
  await ctx.setOffline(true);
  await page.waitForSelector("#offlineBar");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForSelector("#locked", { state: "attached" });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await unlock(page);
  assert.ok(await page.isVisible("#offlineBar"));
  assert.equal(await page.textContent(".entry:first-child strong"), "Revised at the desktop");
  await ctx.setOffline(false);
  await page.waitForSelector("#new");
  assert.ok(await page.isHidden("#offlineBar"));
  await app.control({ action: "replace", session: (await app.control()).session });
  await renew(page);
  await page.waitForSelector("#pin");
  await clear(page);
});

test("a user-verified passkey from the setup guide can unlock a local copy with the computer offline", async t => {
  const { ctx, page } = await setup(t, { guide: true, standalone: true });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal",
    hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, hasHmacSecret: true,
  } });
  await page.tap("#guideSave");
  await page.tap("#savePasskey");
  await page.waitForSelector("#guideTest");
  const stored = await savedRecord(page);
  assert.equal(stored.method, "passkey");
  assert.ok(stored.binding.wrappedKey.ciphertext);
  await page.tap("#guideLock");
  await ctx.setOffline(true);
  await page.tap("#unlockPasskey");
  await page.waitForSelector("#offlineBar");
  assert.equal(await page.locator(".entry").count(), 2);
  await page.tap("#lockNow");
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await page.tap("#unlockPasskey");
  await checkText(page, "unlockStatus", "Couldn’t unlock");
  assert.equal(await page.textContent("#results"), "");
});

test("expiry on a sleeping phone prevents display and erases the saved copy", async t => {
  const { page, ctx } = await setup(t);
  await save(page);
  const until = (await savedRecord(page)).until;
  await ctx.setOffline(true);
  await page.waitForSelector("#offlineBar");
  await page.tap(".entry:first-child");
  await page.evaluate(time => { Date.now = () => time; }, until);
  await renew(page);
  await page.waitForSelector("#pin");
  assert.equal(await page.textContent("#name"), "");
  assert.equal(await page.textContent("#text"), "");
  await clear(page);
});

test("a failed app installation leaves no false success or partial copy", async t => {
  let fail = false;
  const { page } = await setup(t, { fail: url => fail && url === "/phone.js" });
  fail = true;
  await protect(page);
  await page.tap("#protectForm [type=submit]");
  await checkText(page, "protectStatus", "Couldn’t save");
  assert.equal(await savedRecord(page), undefined);
  assert.deepEqual(await page.evaluate(() => caches.keys()), []);
  fail = false;
  await page.fill("#newSecret", password);
  await page.fill("#confirmSecret", password);
  await page.tap("#protectForm [type=submit]");
  await page.waitForSelector("#removeOffline");
  await page.tap("#removeOffline");
  await clear(page);
});

test("locking a live draft clears fields and restores it only with live edit permission", async t => {
  const { ctx, page, app } = await setup(t);
  await save(page);
  const original = await savedRecord(page);
  await page.tap("#new");
  await page.fill("#title", "Unfinished on this phone");
  await page.fill("#content", "A draft that should never be saved offline");
  await page.selectOption("#labelColor", "red");
  await page.check("#favorite");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  assert.equal(await page.inputValue("#content"), "");
  assert.equal(await page.inputValue("#title"), "");
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await unlock(page);
  await checkText(page, "notice", "draft is locked");
  assert.ok(await page.isHidden("#compose"));
  assert.deepEqual(await savedRecord(page), original);
  const setEdit = async edit => app.control({ action: "update", offline: true, mode: "regular", edit,
    session: (await app.control()).session });
  await setEdit(false);
  await ctx.setOffline(false);
  await page.waitForSelector("#offlineBar", { state: "hidden" });
  assert.ok(await page.isHidden("#compose"));
  assert.equal(await page.inputValue("#content"), "");
  await setEdit(true);
  await renew(page);
  await page.waitForSelector("#compose");
  assert.equal(await page.inputValue("#title"), "Unfinished on this phone");
  assert.equal(await page.inputValue("#content"), "A draft that should never be saved offline");
  assert.equal(await page.inputValue("#labelColor"), "red");
  assert.ok(await page.isChecked("#favorite"));
  await page.tap("#save");
  await page.waitForSelector("#reader");
  assert.equal(await page.innerText("#name"), "Unfinished on this phone");
  assert.deepEqual(await savedRecord(page), original);
});

test("online unlock checks for a revoked pairing before displaying any saved prompts", async t => {
  const { page, app } = await setup(t);
  await save(page);
  await page.tap("#settings");
  await page.tap("#lockInSettings");
  await app.control({ action: "replace", session: (await app.control()).session });
  await page.evaluate(() => {
    window.appeared = false;
    new MutationObserver(records => {
      if (records.some(r => r.addedNodes.length)) window.appeared = true;
    }).observe(document.getElementById("results"), { childList: true });
  });
  await page.fill("#unlockSecret", password);
  await page.tap(submit);
  await page.waitForSelector("#pin");
  assert.equal(await page.evaluate(() => window.appeared), false);
  assert.equal(await page.textContent("#results"), "");
  await clear(page);
});

test("offline removal also clears the other open tab without a server or reload", async t => {
  const { page, ctx, proxy } = await setup(t);
  await save(page);
  const other = await ctx.newPage();
  await ctx.setOffline(true);
  await other.goto(proxy.base);
  await unlock(other);
  await page.waitForSelector("#offlineBar");
  await page.tap("#lockNow");
  await other.waitForSelector("#locked");
  assert.equal(await other.textContent("#results"), "");
  await unlock(other);
  await other.tap("#settings");
  await other.tap("#removeOffline");
  for (const tab of [other, page]) {
    await tab.waitForSelector("#reconnect");
    assert.equal(await tab.textContent("#results"), "");
    assert.ok(await tab.isHidden("#locked"));
  }
  await clear(page);
  await ctx.setOffline(false);
  await page.tap("#reconnect");
  await page.waitForSelector(".entry");
  assert.ok(await page.isHidden("#offlineBar"));
});

test("the authenticated expiry cannot be extended by changing a displayed deadline", async t => {
  const { page, ctx } = await setup(t);
  await save(page);
  await page.evaluate(async () => {
    const { profileDatabase } = await import("/browser-access.js");
    const db = await profileDatabase();
    const tx = db.transaction("profile", "readwrite"), store = tx.objectStore("profile");
    const old = store.get("offline");
    old.onsuccess = () => store.put({ ...old.result, until: old.result.until + 60_000 }, "offline");
    await new Promise(resolve => { tx.oncomplete = resolve; });
  });
  await ctx.setOffline(true);
  await page.reload();
  await page.fill("#unlockSecret", password);
  await page.tap(submit);
  await checkText(page, "unlockStatus", "Couldn’t unlock");
  assert.equal(await page.textContent("#results"), "");
});

test("a storage failure leaves the last good copy usable and the form can retry", async t => {
  const { page, ctx } = await setup(t);
  await save(page);
  const original = await savedRecord(page);
  await page.tap("#settings");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key !== "offline") return put.call(this, value, key);
      IDBObjectStore.prototype.put = put;
      throw new DOMException("Storage full", "QuotaExceededError");
    };
  });
  await page.tap("#updateOffline");
  await checkText(page, "offlineStatus", "Couldn’t save");
  assert.deepEqual(await savedRecord(page), original);
  await page.tap("#updateOffline");
  await checkText(page, "offlineStatus", "Saved on");
  assert.notEqual((await savedRecord(page)).stamp, original.stamp);
  await ctx.setOffline(true);
  await page.reload();
  await unlock(page);
  assert.equal(await page.locator(".entry").count(), 2);
});

test("sleeping computer responses use the saved copy and five minutes idle locks it", async t => {
  let sleeping = false;
  const { page } = await setup(t, { fail: url => sleeping && url.startsWith("/api/") });
  await page.clock.install();
  await save(page);
  sleeping = true;
  await renew(page);
  await page.waitForSelector("#offlineBar");
  await page.tap("#tryLive");
  await checkText(page, "notice", "Computer unavailable");
  await page.clock.fastForward(5 * 60_000);
  await page.waitForSelector("#locked");
  assert.equal(await page.textContent("#results"), "");
  await page.fill("#unlockSecret", password);
  await page.tap("#showUnlock");
  assert.equal(await page.getAttribute("#unlockSecret", "type"), "text");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  assert.equal(await page.inputValue("#unlockSecret"), "");
  assert.equal(await page.getAttribute("#unlockSecret", "type"), "password");
});

test("a delayed passkey check still offers passwords and keeps Save visible on short screens", async t => {
  const { page } = await setup(t, { width: 382, height: 580, delayedCapabilities: true });
  await protect(page);
  await page.locator("#confirmSecret").blur();
  const dialog = await page.locator("#protection").boundingBox();
  const button = await page.locator("#protectForm [type=submit]").boundingBox();
  assert.ok(button.y + button.height <= dialog.y + dialog.height);
  await page.tap("#cancelProtect");
  assert.equal(await page.inputValue("#newSecret"), "");
  assert.equal(await savedRecord(page), undefined);
});

test("a permission recheck during a pending refresh sees the newer desktop decision", { timeout: 30_000 }, async t => {
  const { page, app } = await setup(t);
  // Pause the first real response in the loopback fixture. Keep both reads on
  // the browser's connection, including the original origin and credentials.
  const stale = Promise.withResolvers(), resume = Promise.withResolvers();
  const forward = app.phone;
  let reads = 0;
  app.phone = async (url, ...args) => {
    const result = await forward(url, ...args);
    if (url === "/api/library" && ++reads === 1) {
      stale.resolve(result);
      await resume.promise;
    }
    return result;
  };
  await renew(page);
  try {
    const first = await stale.promise;
    assert.equal(first.status, 200);
    assert.equal(first.json().unchanged, true);
    const result = await app.control({ action: "update", mode: "selected", ids: ["two"], edit: false,
      offline: false, session: (await app.control()).session });
    assert.equal(result.state, "paired");
    await renew(page);
    await renew(page);
  } finally { resume.resolve(); }
  await page.waitForSelector("#new", { state: "hidden" });
  assert.equal(reads, 2);
  assert.equal(await page.locator(".entry").count(), 1);
  assert.equal(await page.textContent(".entry strong"), prompts[1].title);
  await page.tap("#settings");
  assert.ok(await page.isHidden("#saveOffline"));
});
