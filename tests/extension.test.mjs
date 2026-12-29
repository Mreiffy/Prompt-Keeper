import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { appDirectory, callMcp, localFetch, mutationHeaders, startTestServer } from "./helpers.mjs";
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
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 15000 });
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
    const insert = picker.getByRole("button", { name: "Insert in chat" });
    await insert.waitFor({timeout:15000});
    try {
      await Promise.all([
        picker.waitForEvent("close", { timeout: 12000 }),
        selector === "textarea" ? insert.click() : picker.keyboard.press("Control+Enter"),
      ]);
    } catch (error) {
      const status = await picker.locator("#launcherMissing").textContent({timeout:1000}).catch(() => "picker closed");
      throw new Error(`Insertion into ${selector} did not finish (${status}).`, { cause:error });
    }
    const content = await page.locator(selector).evaluate(el => el.value ?? el.textContent);
    assert.match(content, /Research Acme for students\. Revised\./);
    if (selector === "textarea") assert.ok(content.startsWith("Draft: "));
    assert.equal(await page.locator("body").getAttribute("data-sent"), null);
  }
  async function selectText(text) {
    await page.evaluate(value => {
      const region = document.createElement("pre");
      region.textContent = value;
      document.body.append(region);
      getSelection().selectAllChildren(region);
    }, text);
    const [capture] = await Promise.all([
      context.waitForEvent("page", { timeout: 15000 }),
      worker.evaluate(async ({url, text}) => {
        const [tab] = await chrome.tabs.query({ url });
        await captureSelection({ selectionText: text.replaceAll("\n", " ") }, tab);
      }, { url:page.url(), text }),
    ]);
    await capture.locator("#captureDialog[open]").waitFor();
    assert.match(new URL(capture.url()).search, /^\?capture=[a-f0-9-]{36}$/);
    assert.equal(await capture.inputValue("#captureContent"), text);
    return capture;
  }
  const capture = await selectText("My selection\nKeep this formatting.");
  assert.equal((await server.state()).store.prompts.length, 2);
  const closed = capture.waitForEvent("close", { timeout: 12000 });
  await capture.fill("#captureTitle", "From a chat");
  await capture.getByRole("button", { name: "Create prompt" }).click();
  await closed;
  assert.ok((await server.state()).store.prompts.some(p => p.title === "From a chat" && p.content === "My selection\nKeep this formatting."));

  async function readVault() {
    const response = await localFetch(server.base + "/api/vault");
    assert.equal(response.status, 200);
    return response.json();
  }
  await t.test("private capture waits for confirmation and never sends the selection to the library or chat", async () => {
    const original = (await server.state()).store;
    const title = "Confidential fixture", text = "Secluded selection\nKeep the line break.";
    const picker = await selectText(text);
    const sent = [];
    picker.on("request", req => sent.push(req.url(), req.postData() || ""));
    await picker.selectOption("#captureType", "private");
    await picker.fill("#captureTitle", title);
    await picker.click("#captureSave");
    await picker.fill("#vaultSecret","test"); await picker.fill("#vaultConfirm","test");
    await picker.click("#vaultSubmit");
    await picker.waitForSelector("#vaultEditor");
    assert.equal(await picker.inputValue("#captureContent"), "");
    assert.equal(await picker.inputValue("#vaultTitle"), title);
    assert.equal(await picker.inputValue("#vaultContent"), text);
    await picker.locator("#vaultStatus").filter({hasText:"Encrypted draft saved"}).waitFor();
    const before = (await readVault()).revision;
    const browserStorage = await picker.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    const extensionStorage = await worker.evaluate(async () => JSON.stringify([await chrome.storage.local.get(), await chrome.storage.session.get()]));
    const closed = picker.waitForEvent("close", { timeout: 12000 });
    await picker.getByRole("button", {name:"Save private prompt"}).click();
    await closed;
    const record = await readVault();
    assert.notEqual(record.revision, before);
    assert.deepEqual((await server.state()).store, original);
    const config = (await (await localFetch(server.base + "/api/mcp-config")).json()).mcpServers["prompt-keeper"];
    const [list, search] = callMcp(config, [["prompts/list",{}], ["tools/call",{name:"search_prompts", arguments:{query:"Secluded"}}]]);
    assert.equal(JSON.parse(search.result.content[0].text).total, 0);
    for (const value of [title, "Secluded selection"]) {
      assert.ok(!JSON.stringify([sent, browserStorage, extensionStorage, record, list]).includes(value));
    }
    assert.equal(await page.locator("body").getAttribute("data-sent"), null);
    const check = await context.newPage();
    await check.goto(server.base);
    await check.click("#privatePromptsBtn");
    await check.fill("#vaultSecret", "test"); await check.click("#vaultSubmit");
    await check.locator("#vaultList button").filter({hasText:title}).click();
    assert.equal(await check.inputValue("#vaultContent"), text);
    await check.close();
  });
  await t.test("closing private capture before unlock discards the selection", async () => {
    const before = await server.state();
    const beforeVault = await readVault();
    const picker = await selectText("Closing without saving");
    await picker.selectOption("#captureType", "private");
    await picker.click("#captureSave");
    await picker.waitForSelector("#vaultSecret");
    // Escape closes the capture window on keydown, so it cannot reliably receive keyup.
    await Promise.all([
      picker.waitForEvent("close", { timeout: 12000 }),
      picker.keyboard.down("Escape"),
    ]);
    assert.deepEqual((await server.state()).store, before.store);
    assert.deepEqual(await readVault(), beforeVault);
  });
});
