import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtures, localFetch, mutationHeaders } from "./helpers.mjs";
import { origin, routePhone, startPhoneServer } from "./phone-fixture.mjs";

const { chromium } = await import(process.env.PROMPT_KEEPER_PLAYWRIGHT_MODULE || "playwright");
const prompts = [
  { ...fixtures[0], color: "blue", title: "<Brief>", content: "Explain {{topic}} for {{reader=writers|designers}}." },
  { ...fixtures[1], color: "green" },
  { ...fixtures[0], id: "terminal", kind: "command", title: "Desktop only" },
];

async function open(t, width = 390) {
  const app = await startPhoneServer({ prompts });
  t.after(() => app.stop());
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true,
    permissions: ["clipboard-read", "clipboard-write"] });
  const errors = [], outside = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", err => errors.push(err.message));
  page.on("dialog", dialog => dialog.accept());
  page.on("request", req => { if (new URL(req.url()).origin !== origin) outside.push(new URL(req.url()).origin); });
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); assert.deepEqual(outside, []); });
  await routePhone(page, app);
  return { app, browser, page };
}
const renew = page => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const paired = async (page, app, settings = {}) => {
  const code = await app.control({ action: "start", mode: "regular", edit: true, ...settings });
  await page.goto(origin + "/#pair=" + code.secret);
  await page.waitForSelector("#list");
  assert.equal(page.url(), origin + "/");
  return code;
};
async function desktopEdit(app, id, content) {
  const state = await app.state();
  const item = state.store.prompts.find(p => p.id === id);
  const res = await localFetch(app.base + "/api/state", { method: "PUT", headers: mutationHeaders(state),
    body: JSON.stringify({ changes: [{ ...item, content }] }) });
  assert.equal(res.status, 200);
}

test("desktop pairing defaults to one read-only prompt, accepts a manual code and can revoke access", async t => {
  const { app, browser, page } = await open(t, 320);
  const desktop = await browser.newPage({ viewport: { width: 1200, height: 780 } });
  desktop.setDefaultTimeout(8000);
  await desktop.goto(await app.browserUrl());
  await desktop.waitForSelector(".prompt-card");
  assert.ok(await desktop.isHidden("#phoneIndicator"));
  await desktop.click("#settingsBtn");
  await desktop.click("#phoneSettings");
  await desktop.waitForSelector("#phoneStart:enabled");
  assert.equal(await desktop.locator("#phoneItems input").count(), 2);
  assert.equal(await desktop.locator("#phoneItems input:checked").count(), 1);
  assert.equal(await desktop.isChecked("#phoneEdit"), false);
  assert.equal(await desktop.isChecked("#phoneOffline"), false);
  assert.ok(await desktop.isHidden("#phoneOfflineHint"));
  assert.equal(await desktop.inputValue("#phoneDays"), "1");
  await desktop.selectOption("#phoneDays", "7");
  await desktop.fill("#phoneFilter", "nothing matches");
  await desktop.press("#phoneFilter", "Enter");
  assert.equal((await app.control()).state, "off");
  assert.match(await desktop.textContent("#phoneItems"), /No matching/);
  assert.equal(await desktop.textContent("#phoneCount"), "1 selected");
  await desktop.click("#phoneStart");
  await desktop.waitForSelector("#phoneQR");
  await desktop.click("#phoneManual summary");
  const pin = await desktop.innerText("#phonePIN");
  assert.match(pin, /^\d{4} \d{4}$/);
  assert.equal(await desktop.innerText("#phoneURL"), origin);
  await page.goto(origin);
  await page.waitForSelector("#pin");
  await fits(page);
  await page.fill("#pin", pin);
  await page.tap("#pair button");
  await page.waitForSelector(".entry");
  assert.equal(await page.locator(".entry").count(), 1);
  assert.equal(await page.innerText("#accessLabel"), "View only");
  assert.ok(await page.isHidden("#new"));
  await page.tap(".entry");
  await page.waitForSelector("#reader");
  assert.ok(await page.isHidden("#edit"));
  await desktop.waitForSelector("#phoneActive");
  assert.equal((await app.control()).days, 7);
  assert.ok(await desktop.isHidden("#phoneDays"));
  assert.ok(await desktop.isVisible("#phoneIndicator"));
  assert.equal(await desktop.textContent("#phonePIN"), "");
  assert.equal(await desktop.getAttribute("#phoneQR", "src"), null);
  assert.equal((await app.control()).offline, false);
  await desktop.check("#phoneOffline");
  assert.ok(await desktop.isVisible("#phoneOfflineHint"));
  assert.match(await desktop.innerText("#phoneOfflineHint"), /even if you turn access off/);
  await desktop.click("#phoneStart");
  await desktop.waitForFunction(() => document.getElementById("phoneStatus").textContent === "Access saved.");
  assert.equal((await app.control()).offline, true);
  await desktop.click("#phoneStop");
  await desktop.waitForSelector("#phoneIndicator", { state: "hidden" });
  assert.match(await desktop.innerText("#phoneStatus"), /saved copy/);
  await renew(page);
  await page.waitForSelector("#forget");
  assert.ok(await page.isHidden("#workspace"));
  await page.tap("#forget");
  await page.waitForSelector("#pin");
  assert.equal(await page.textContent("#text"), "");
});

test("iPhone keeps its appearance and key, filters by color and verifies the latest text before copying", async t => {
  const { page, app } = await open(t);
  const code = await paired(page, app);
  await page.tap("#settings");
  await page.selectOption("#appearanceMode", "dark");
  await page.tap("#done");
  await page.reload();
  await page.waitForSelector(".entry");
  assert.equal(await page.getAttribute("html", "data-theme"), "dark");
  assert.match(await page.innerText("#release"), /^Version \d+\.\d+\.\d+$/);
  assert.equal(await page.locator(".entry").count(), 2);
  await page.selectOption("#colors", "green");
  await page.tap("#favorites");
  assert.equal(await page.innerText("#empty h2"), "No matching prompts");
  await page.tap("#clear");
  await page.fill("#query", "research");
  assert.equal(await page.innerText(".entry strong"), "<Brief>");
  await fits(page);
  await page.tap(".entry");
  await page.waitForSelector("#reader");
  assert.ok(await page.isDisabled("#copy"));
  await page.fill("#fields input", "typography");
  await page.selectOption("#fields select", "designers");
  assert.equal(await page.innerText("#text"), "Explain typography for designers.");
  await desktopEdit(app, "one", "Discuss {{topic}} for {{reader=writers|designers}}.");
  await page.tap("#copy");
  await page.waitForFunction(() => document.getElementById("missing").textContent.includes("changed"));
  assert.equal(await page.innerText("#text"), "Discuss typography for designers.");
  await page.tap("#copy");
  await page.waitForFunction(() => document.getElementById("missing").textContent.includes("Copied"));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Discuss typography for designers.");
  await app.control({ action: "replace", session: code.session });
  await renew(page);
  await page.waitForSelector("#pin");
  assert.equal(await page.textContent("#text"), "");
  assert.equal(await page.textContent("#results"), "");
  assert.equal(await page.inputValue("#query"), "");
});

test("new prompts, changed permissions and conflicting edits stay safe in a narrow browser", async t => {
  const { page, app } = await open(t, 320);
  await paired(page, app, { mode: "selected", ids: [] });
  assert.equal(await page.innerText("#empty h2"), "No prompts yet");
  await page.tap("#new");
  await page.fill("#title", "Draft a reply");
  await page.fill("#content", "Answer the email");
  await page.selectOption("#labelColor", "purple");
  await page.check("#favorite");
  await fits(page);
  await page.tap("#save");
  await page.waitForSelector("#reader");
  const created = (await app.state()).store.prompts.find(p => p.title === "Draft a reply");
  assert.equal(created.color, "purple");
  assert.ok(created.favorite);
  await page.tap("#edit");
  await page.fill("#content", "Phone draft");
  const update = async edit => {
    await app.control({ action: "update", session: (await app.control()).session,
      mode: "selected", ids: [created.id], edit });
    await renew(page);
    await page.waitForSelector("#save", { state: edit ? "visible" : "hidden" });
    assert.equal(await page.inputValue("#content"), "Phone draft");
    assert.equal(await page.isEditable("#content"), edit);
  };
  await update(false);
  await update(true);
  await desktopEdit(app, created.id, "Desktop revision");
  await page.tap("#save");
  await page.waitForSelector("#conflict");
  assert.equal(await page.inputValue("#content"), "Phone draft");
  await fits(page);
  await page.tap("#saveCopy");
  await page.waitForSelector("#reader");
  const latest = (await app.state()).store.prompts.filter(p => p.title === "Draft a reply");
  assert.deepEqual(latest.map(p => p.content), ["Desktop revision", "Phone draft"]);
  const session = (await app.control()).session;
  await app.control({ action: "update", session, mode: "selected", ids: [created.id], edit: false });
  await renew(page);
  await page.waitForSelector("#list");
  assert.equal(await page.textContent("#text"), "");
  assert.ok(await page.isHidden("#new"));
  assert.equal(await page.locator(".entry").count(), 1);
  await page.tap("#settings");
  await page.tap("#disconnect");
  await page.waitForSelector("#pin");
  assert.equal((await app.control()).state, "off");
});
