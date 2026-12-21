import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { appDirectory, localFetch, mutationHeaders, startTestServer } from "./helpers.mjs";
const { chromium } = await import(process.env.PROMPT_KEEPER_PLAYWRIGHT_MODULE || "playwright");

test("the browser extension inserts a filled prompt into the selected draft without sending it", async t => {
  const server = await startTestServer();
  t.after(() => server.stop());
  const chat = createServer((_req, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end('<title>Chat fixture</title><form><textarea aria-label="Message">Draft: </textarea><button>Send</button></form><div role="textbox" contenteditable="true"></div>');
  });
  await new Promise(resolve => chat.listen(0, "127.0.0.1", resolve));
  t.after(() => { chat.closeAllConnections(); return new Promise(resolve => chat.close(resolve)); });
  const root = await mkdtemp(path.join(tmpdir(), "prompt-keeper-extension-"));
  const ext = path.join(appDirectory, "extension");
  const context = await chromium.launchPersistentContext(root, { channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext] });
  t.after(async () => { await context.close(); await rm(root, { recursive: true, force: true }); });
  context.setDefaultTimeout(6000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  await worker.evaluate(port => chrome.storage.local.set({ port }), Number(new URL(server.base).port));
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:" + chat.address().port);
  await page.evaluate(() => document.querySelector("form").addEventListener("submit", e => { e.preventDefault(); document.body.dataset.sent = "yes"; }));

  for (const selector of ["textarea", "[contenteditable]"]) {
    await page.focus(selector);
    await page.keyboard.press("End");
    const [picker] = await Promise.all([
      context.waitForEvent("page", { timeout: 15000 }),
      worker.evaluate(async url => {
        const [tab] = await chrome.tabs.query({ url });
        await openPicker(tab);
      }, page.url()),
    ]);
    await picker.waitForURL(url => url.protocol !== "about:", { waitUntil: "commit", timeout: 15000 });
    const destination = new URL(picker.url());
    assert.equal(destination.origin, server.base, `Extension opened ${destination.pathname}${destination.hash}`);
    assert.equal(destination.searchParams.get("launcher"), "1");
    if (selector === "textarea") {
      await picker.fill("#localAccessCode", await server.browserCode());
      await picker.getByRole("button", { name: "Connect browser" }).click();
    }
    await picker.locator('[data-launcher-id="one"]').click();
    await picker.fill('[data-launcher-var="company"]', "Acme"); await picker.fill('[data-launcher-var="audience"]', "students");
    if (selector === "textarea") {
      const state = await server.state();
      const updated = { ...state.store.prompts.find(p => p.id === "one"), content: "Research {{company}} for [AUDIENCE]. Revised." };
      const save = await localFetch(server.base + "/api/state", {
        method: "PUT", headers: mutationHeaders(state), body: JSON.stringify({changes:[updated]})
      });
      assert.equal(save.status, 200);
      await picker.click("#launcherInsertBtn");
      await picker.locator("#launcherMissing").filter({hasText:"Review it"}).waitFor();
      assert.equal(await page.inputValue(selector), "Draft: ");
      assert.equal(await picker.locator("#launcherPreview").innerText(), "Research Acme for students. Revised.");
    }
    const closed = picker.waitForEvent("close", { timeout: 12000 });
    if (selector === "textarea") await picker.getByRole("button", { name: "Insert in chat" }).click();
    else await picker.keyboard.press("Control+Enter");
    await closed;
    const content = await page.locator(selector).evaluate(el => el.value ?? el.textContent);
    assert.match(content, /Research Acme for students\. Revised\./);
    if (selector === "textarea") assert.ok(content.startsWith("Draft: "));
    assert.equal(await page.locator("body").getAttribute("data-sent"), null);
  }
  await page.evaluate(() => {
    const region = document.createElement("pre");
    region.textContent = "My selection\nKeep this formatting.";
    document.body.append(region);
    getSelection().selectAllChildren(region);
  });
  const [capture] = await Promise.all([
    context.waitForEvent("page", { timeout: 15000 }),
    worker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      await captureSelection({ selectionText: "My selection Keep this formatting." }, tab);
    }, page.url()),
  ]);
  await capture.locator("#captureDialog[open]").waitFor();
  assert.ok(!capture.url().includes("selection"));
  assert.equal(await capture.inputValue("#captureContent"), "My selection\nKeep this formatting.");
  assert.equal((await server.state()).store.prompts.length, 2);
  const closed = capture.waitForEvent("close", { timeout: 12000 });
  await capture.fill("#captureTitle", "From a chat");
  await capture.getByRole("button", { name: "Create prompt" }).click();
  await closed;
  assert.ok((await server.state()).store.prompts.some(p => p.title === "From a chat" && p.content === "My selection\nKeep this formatting."));
});
