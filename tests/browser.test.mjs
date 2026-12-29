import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import path from "node:path";
import { EOL, tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { LibraryStorage } from "../storage.mjs";
import { callMcp, fixtures, mutationHeaders, localFetch as fetch, startTestServer } from "./helpers.mjs";

const { chromium } = await import(process.env.PROMPT_KEEPER_PLAYWRIGHT_MODULE || "playwright");
const require = createRequire(import.meta.url);
const evidence = process.env.PROMPT_KEEPER_QA_DIR || path.join(tmpdir(), "prompt-keeper-qa");
await mkdir(evidence, { recursive: true });

async function setup(t, options = {}) {
  const server = await startTestServer(options);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"], bypassCSP: options.audit || false });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (!request.url().startsWith(server.base)) external.push(request.url()); });
  page.on("dialog", dialog => dialog.accept());
  t.after(async () => { await browser.close(); await server.stop(); });
  await page.goto(await server.browserUrl());
  await page.waitForSelector(".prompt-card");
  return { server, browser, context, page, errors, external };
}
const saved = (page) => page.waitForFunction(() => document.querySelector("#saveState").textContent === "All changes saved");
async function saveAfter(page, action) {
  const response = page.waitForResponse(r => r.url().endsWith("/api/state") && r.request().method() === "PUT" && r.status() === 200);
  await action(); await response; await saved(page);
}
const textIncludes = (page, selector, text) => page.waitForFunction(({ selector, text }) => document.querySelector(selector)?.textContent.includes(text), { selector, text });
async function pickColor(page, selector, value) {
  await page.click(selector);
  await page.click(`#colorPicker [value="${value}"]`);
}
async function createPrompt(page, title, content) {
  await page.click("#newPromptBtn"); await page.fill("#captureTitle", title); await page.fill("#captureContent", content); await page.locator('#captureForm button[type="submit"]').click(); await saved(page);
}
async function startPrivateCapture(page, title, content) {
  await page.click("#newPromptBtn"); await page.selectOption("#captureType", "private");
  await page.fill("#captureTitle", title); await page.fill("#captureContent", content);
  await page.click("#captureSave");
}
async function edit(page, id) { if (id) await page.locator(`[data-prompt-id="${id}"] .card-select`).click(); await page.click("#editToggleBtn"); }

test("a fresh library opens with the Essentials and matches the Discover catalog", async t => {
  const { page, server } = await setup(t, { freshLibrary: true });
  const { suggestions } = await (await fetch(server.base + "/data/suggestions.json")).json();
  const essentials = suggestions.filter(template => template.collection === "Essentials");
  const { store } = await server.state();
  for (const title of ["Deepen this task", "Weigh a decision", "Check a claim", "Write for your reader"]) {
    const template = essentials.find(item => item.title === title);
    assert.ok(template, title);
    assert.deepEqual(store.prompts.filter(item => item.title === title).map(item => item.content), [template.content]);
  }
  assert.equal(await page.locator("#useTitle").innerText(), "Deepen this task");
  await saveAfter(page, () => page.click("#copyPromptBtn"));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), essentials.find(item => item.id === "deepen-this-task").content);
  await page.locator('[data-view="foundry"]').click(); await page.fill("#searchInput", "Essentials");
  assert.equal(await page.locator(".suggestion-card").count(), essentials.length);
  assert.equal(await page.locator("#addSuggestionBtn").innerText(), "Open in library");
});

test("prompt lifecycle, editing, history, favorites, and reversible Trash", async (t) => {
  const { server, page, errors, external } = await setup(t);
  await t.test("default use view has only the inputs it needs", async () => {
    assert.equal(await page.locator("#variableFields input").count(), 2);
    assert.equal(await page.locator("#copyPromptBtn").isDisabled(), true);
    await page.fill('[data-var="company"]', "Acme"); await page.fill('[data-var="audience"]', "investors");
    assert.match(await page.locator("#renderedPrompt").innerText(), /Research Acme for investors/);
    assert.match(await page.locator("#renderedPrompt").innerText(), /\[company\].*\[DOC\]\(https:/);
    await saveAfter(page, () => page.click("#copyPromptBtn"));
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Research Acme for investors/);
    assert.equal((await server.state()).store.prompts.find(p => p.id === "one").useCount, 1);
    await page.click("#clearVarsBtn"); assert.equal(await page.inputValue('[data-var="company"]'), "");
    await page.locator('[data-prompt-id="two"] .card-select').click();
    assert.equal(await page.locator("#variableSection").isHidden(), true);
  });
  await t.test("capture creates a durable prompt and preserves input on cancel", async () => {
    await page.click("#newPromptBtn"); await page.fill("#captureTitle", "Kept capture draft"); await page.click("#captureCancelBtn"); await page.click("#newPromptBtn");
    assert.equal(await page.inputValue("#captureTitle"), "Kept capture draft");
    await page.click("#captureCancelBtn");
    await createPrompt(page, "Reusable prompt", "Explain {{topic}} to [AUDIENCE].");
    assert.equal(await page.evaluate(() => document.activeElement.id), "var-topic");
    await page.reload(); await page.waitForSelector("#useTitle");
    assert.equal(await page.locator("#useTitle").innerText(), "Reusable prompt");
  });
  await t.test("tags, collections, and notes survive an actual reload", async () => {
    await edit(page);
    await page.fill("#collectionInput", "My collection"); await page.fill("#tagInput", "#Work, RESEARCH, work,");
    await page.fill("#notesInput", "Keep this important context."); await saved(page);
    assert.equal(await page.locator(".tag-pill").count(), 2);
    await page.fill("#tagInput", "work"); await page.press("#tagInput", "Enter");
    assert.equal(await page.locator(".tag-pill").count(), 2);
    await page.locator('[data-remove-tag="work"]').click(); await saved(page);
    await page.reload(); await page.waitForSelector(".prompt-card"); await edit(page);
    assert.equal(await page.inputValue("#collectionInput"), "My collection");
    assert.equal(await page.inputValue("#notesInput"), "Keep this important context.");
    assert.equal(await page.locator(".tag-pill").count(), 1);
  });
  await t.test("refinement is a non-destructive preview and keeps restore points", async () => {
    const original = await page.inputValue("#contentInput");
    await page.click("#improvePromptBtn"); await page.waitForSelector("#reviewDialog[open]");
    assert.match(await page.locator("#reviewPreview").innerText(), /Constraints:/);
    await page.click("#reviewCancelBtn"); assert.equal(await page.inputValue("#contentInput"), original);
    await page.click("#improvePromptBtn"); await page.click("#reviewApplyBtn"); await saved(page);
    assert.match(await page.inputValue("#contentInput"), /Quality bar:/);
    await page.click("#improvePromptBtn"); assert.equal(await page.locator("#reviewDialog").isVisible(), false);
    await page.locator("#historyPanel > summary").click();
    await page.locator("#versionList button").first().click(); await saveAfter(page, () => page.click("#compareRestoreBtn"));
    assert.equal(await page.inputValue("#contentInput"), original);
  });
  await t.test("focus mode and accessible tab keyboard navigation work", async () => {
    await page.click("#focusBtn"); assert.equal(await page.locator("body").evaluate(el => el.classList.contains("writing-mode")), true);
    await page.keyboard.press("Escape"); assert.equal(await page.locator("body").evaluate(el => el.classList.contains("writing-mode")), false);
    await page.focus("#editToggleBtn"); await page.keyboard.press("ArrowLeft"); assert.equal(await page.locator("#useModeBtn").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowRight"); assert.equal(await page.locator("#editToggleBtn").getAttribute("aria-selected"), "true");
  });
  await t.test("favorite, duplicate, undo, and restore preserve prompt data", async () => {
    await page.click("#favoriteBtn"); await saved(page);
    await page.locator('[data-view="favorites"]').click(); assert.equal(await page.locator(".prompt-card").count(), 2);
    await page.locator('.card-select[aria-label="Open Reusable prompt"]').click();
    await page.locator("#promptMenu > summary").click(); await page.click("#duplicateBtn"); await saved(page);
    assert.match(await page.inputValue("#titleInput"), /copy$/);
    await page.locator("#promptMenu > summary").click(); await page.click("#deleteBtn"); await page.click("#toastAction"); await saved(page);
    assert.equal((await server.state()).store.prompts.filter(p => p.deletedAt).length, 0);
    await page.locator("#promptMenu > summary").click(); await page.click("#deleteBtn"); await saved(page);
    await page.locator('[data-view="trash"]').click(); assert.equal(await page.locator("#trashNotice").isVisible(), true);
    assert.equal(await page.locator("#useView").isHidden(), true);
    await page.click("#restorePromptBtn"); await saved(page);
    assert.equal((await server.state()).store.prompts.filter(p => p.deletedAt).length, 0);
  });
  await t.test("all sorts, search empty states, and collection/tag filters work", async () => {
    await page.locator('[data-view="all"]').click();
    for (const value of ["updated", "title", "used", "created", "smart"]) { await page.selectOption("#sortSelect", value); assert.ok(await page.locator(".prompt-card").count() >= 3); }
    await page.fill("#searchInput", "not-a-matching-prompt-347"); assert.equal(await page.locator(".prompt-card").count(), 0); assert.equal(await page.locator("#detailContent").isHidden(), true);
    await page.click("#resetFiltersBtn");
    await page.locator('[data-collection="Research"]').click(); assert.equal(await page.locator(".prompt-card").count(), 1); assert.equal(await page.locator("#useTitle").innerText(), "Company brief");
    await page.click("#clearCollectionBtn"); await page.locator("#tagFilterGroup > summary").click(); await page.locator('[data-tag="writing"]').click(); assert.equal(await page.locator(".prompt-card").count(), 1);
    await page.click("#clearTagsBtn");
  });
  await t.test("Discover imports once and opens existing templates", async () => {
    assert.ok(!(await server.state()).store.prompts.some(prompt => prompt.collection === "Essentials"));
    await page.locator('[data-view="foundry"]').click(); await page.fill("#searchInput", "weigh a decision");
    assert.ok(await page.locator(".suggestion-card").count() > 0); await page.click("#addSuggestionBtn"); await saved(page);
    const count = (await server.state()).store.prompts.length;
    await page.fill('[data-var="decision"]', "Repair my laptop or replace it?");
    await textIncludes(page, "#renderedPrompt", "Repair my laptop or replace it?");
    await page.locator('[data-view="foundry"]').click(); await page.fill("#searchInput", "weigh a decision");
    assert.equal(await page.locator("#addSuggestionBtn").innerText(), "Open in library"); await page.click("#addSuggestionBtn");
    assert.equal((await server.state()).store.prompts.length, count);
  });
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
});

test("prompt colors work from the keyboard and list without changing history or typed inputs", async t => {
  const { server, page, errors } = await setup(t);
  const button = page.locator("#promptColorBtn");
  const label = selector => page.locator(selector + " .color-badge").innerText();
  assert.ok(await page.locator("#colorFilterGroup").isHidden());
  await button.press("Enter");
  assert.equal(await page.locator("#colorPicker [aria-pressed=true]").innerText(), "No color");
  await page.keyboard.press("Escape");
  assert.ok(await button.evaluate(el => el === document.activeElement));
  await button.press("Space");
  for (const key of ["Home", "ArrowDown", "ArrowRight"]) await page.keyboard.press(key);
  assert.equal(await page.evaluate(() => document.activeElement.value), "blue");
  await saveAfter(page, () => page.keyboard.press("Enter"));
  assert.equal(await label('[data-prompt-id="one"]'), "Blue");
  const first = (await server.state()).store.prompts.find(p => p.id === "one");
  assert.equal(first.updatedAt, fixtures[0].updatedAt);
  assert.equal(first.versions.length, 0);
  assert.equal(first.favorite, true);
  await page.reload(); await page.waitForSelector(".prompt-card");
  assert.equal(await label("#promptColorBtn"), "Blue");
  await page.fill('[data-var="company"]', "Still here");
  await saveAfter(page, () => pickColor(page, '[data-prompt-id="two"] .card-color', "blue"));
  assert.equal(await page.inputValue('[data-var="company"]'), "Still here");
  assert.equal(await page.locator('[data-filter-color="blue"] .count-pill').innerText(), "2");
  await page.click('[data-filter-color="blue"]');
  await saveAfter(page, () => pickColor(page, "#promptColorBtn", "purple"));
  assert.ok(await page.locator("#activeFilters").isHidden());
  assert.equal(await page.inputValue('[data-var="company"]'), "Still here");
  await saveAfter(page, () => pickColor(page, "#promptColorBtn", ""));
  await page.click('[data-filter-color=""]');
  assert.deepEqual(await page.locator(".card-title").allTextContents(), ["Company brief"]);
  await page.click("#clearColorBtn");
  assert.equal(await page.locator(".prompt-card").count(), 2);
  assert.ok(!("color" in (await server.state()).store.prompts.find(p => p.id === "one")));
  assert.deepEqual(errors, []);
});

test("color filters combine with search, collections and tags and stay out of Discover", async t => {
  const prompts = [{ ...fixtures[0], color: "green" }, { ...fixtures[1], color: "green" }, { ...fixtures[1], id: "third", color: "pink" }];
  const { page } = await setup(t, { prompts });
  await page.click('[data-filter-color="green"]');
  await page.click('[data-collection="Writing"]');
  await page.click("#tagFilterGroup > summary");
  await page.click('[data-tag="writing"]');
  assert.equal(await page.locator('[data-filter-color="green"] .count-pill').innerText(), "1");
  assert.equal(await page.locator('[data-filter-color="pink"] .count-pill').innerText(), "1");
  assert.equal(await page.locator(".prompt-card").getAttribute("data-prompt-id"), "two");
  await page.fill("#searchInput", "no matching item");
  await textIncludes(page, ".search-empty", "No matching prompts");
  assert.equal(await page.locator('[data-filter-color="green"] .count-pill').innerText(), "0");
  await page.click('[data-empty-action="clear"]');
  assert.equal(await page.locator(".prompt-card").count(), 3);
  await page.click('[data-filter-color="pink"]');
  await page.click("#foundryToggleBtn");
  assert.ok(await page.locator("#colorFilterGroup").isHidden());
  await page.click('[data-view="all"]');
  assert.equal(await page.locator(".prompt-card").count(), 3);
});

test("choosing a color at the bottom of the sidebar keeps the active row in view", async t => {
  const prompts = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"].map((color, i) =>
    ({ ...fixtures[1], id: "label-" + i, color, collection: "Collection " + i }));
  const { page } = await setup(t, { prompts });
  const option = page.locator('[data-filter-color="blue"]');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 580 });
    if (width === 320) await page.click("#mobileFiltersBtn");
    await option.evaluate(el => el.scrollIntoView({ block: "end" }));
    const top = (await option.boundingBox()).y;
    await option.click();
    assert.equal(await option.getAttribute("aria-pressed"), "true");
    assert.equal((await option.boundingBox()).y, top);
    assert.ok(await option.evaluate(el => document.activeElement === el &&
      el.getBoundingClientRect().bottom <= el.closest(".tag-panel").getBoundingClientRect().bottom + 1));
    await page.click("#clearColorBtn");
    assert.equal(await page.locator(".prompt-card").count(), prompts.length);
  }
});

test("color labels in narrow capture survive editing, duplication, Trash and restore", async t => {
  const { server, page } = await setup(t);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.click("#newPromptBtn");
  await page.click("#captureColorBtn");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#captureDialog").isVisible());
  await pickColor(page, "#captureColorBtn", "red");
  await page.fill("#captureTitle", "Label testing");
  await page.fill("#captureContent", "Read my notes.");
  await saveAfter(page, () => page.click("#captureSave"));
  assert.equal(await page.locator("#promptColorBtn").getAttribute("aria-label"), "Change color (Red)");
  await page.click("#backToLibraryBtn");
  await page.click("#mobileFiltersBtn");
  await page.click('[data-filter-color="red"]');
  await page.click("#mobileFiltersBtn");
  assert.equal(await page.locator(".prompt-card").count(), 1);
  await page.click(".card-select"); await edit(page);
  await saveAfter(page, () => page.fill("#contentInput", "Check my notes."));
  await page.click("#promptMenu > summary");
  await saveAfter(page, () => page.click("#duplicateBtn"));
  await page.click("#promptMenu > summary");
  await saveAfter(page, () => page.click("#deleteBtn"));
  if (await page.locator("#backToLibraryBtn").isVisible()) await page.click("#backToLibraryBtn");
  await page.click('[data-view="trash"]');
  assert.equal(await page.locator(".card-color").count(), 0);
  await page.click(".card-select");
  assert.ok(await page.locator("#promptColorBtn").isHidden());
  assert.equal(await page.locator("#useMeta .color-badge").innerText(), "Red");
  await saveAfter(page, () => page.click("#restorePromptBtn"));
  const copies = (await server.state()).store.prompts.filter(p => p.content === "Check my notes." && !p.deletedAt);
  assert.deepEqual(copies.map(p => p.color), ["red", "red"]);
  await page.click("#newPromptBtn");
  assert.equal(await page.locator("#captureColorBtn").getAttribute("value"), "");
});

test("color changes merge with another window's text edits and preserve conflicting choices", async t => {
  const { server, page, context } = await setup(t);
  const other = await context.newPage();
  await other.goto(server.base); await other.waitForSelector(".prompt-card");
  await edit(other, "one");
  await saveAfter(page, () => pickColor(page, "#promptColorBtn", "blue"));
  await saveAfter(other, () => other.fill("#notesInput", "An independent edit"));
  const item = (await server.state()).store.prompts.find(p => p.id === "one");
  assert.equal(item.notes, "An independent edit");
  assert.equal(item.color, "blue");
  await page.reload(); await page.waitForSelector(".prompt-card");
  await saveAfter(other, () => pickColor(other, "#promptColorBtn", "pink"));
  await pickColor(page, "#promptColorBtn", "red");
  await textIncludes(page, "#saveState", "conflict");
  assert.equal((await server.state()).store.prompts.find(p => p.id === "one").color, "pink");
  await saveAfter(page, () => page.click("#recoverDraftBtn"));
  const choices = (await server.state()).store.prompts.filter(p => p.notes === item.notes);
  assert.deepEqual(choices.map(p => p.color).sort(), ["pink", "red"]);
});

test("private color labels and color-only recovery drafts stay encrypted and clear on lock", async t => {
  const { server, page, errors } = await setup(t);
  const unlock = async () => {
    await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", "test"); await page.click("#vaultSubmit");
    await page.waitForSelector("#vaultWorkspace");
  };
  const save = () => page.getByRole("button", { name: "Save private prompt" }).click();
  await page.click("#newPromptBtn"); await page.selectOption("#captureType", "private");
  await page.fill("#captureTitle", "Private example"); await page.fill("#captureContent", "A private note.");
  await pickColor(page, "#captureColorBtn", "pink");
  await page.click("#captureSave");
  await page.fill("#vaultSecret", "test"); await page.fill("#vaultConfirm", "test"); await page.click("#vaultSubmit");
  await page.waitForSelector("#vaultEditor");
  assert.equal(await page.locator("#captureColorBtn").getAttribute("value"), "");
  assert.equal(await page.locator("#vaultColorBtn").getAttribute("value"), "pink");
  await save();
  await textIncludes(page, "#vaultList", "Pink");
  await page.click("#vaultList button");
  await pickColor(page, "#vaultColorBtn", "purple");
  await textIncludes(page, "#vaultStatus", "Encrypted draft saved");
  await page.click("#vaultColorBtn");
  await page.evaluate(() => window.dispatchEvent(new Event("promptKeeperLockPrivate")));
  assert.equal(await page.locator("#vaultDialog[open], #colorPicker[open], #colorPicker [aria-pressed], #vaultList button").count(), 0);
  assert.equal(await page.locator("#vaultColorBtn").getAttribute("value"), "");
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Private example|private note|purple|pink/);
  assert.doesNotMatch(JSON.stringify((await server.state()).store), /Private example|private note|purple|pink/);
  assert.ok(await page.locator("#colorFilterGroup").isHidden());
  await page.reload(); await unlock();
  await textIncludes(page, "#vaultStatus", "Recovered");
  assert.equal(await page.locator("#vaultColorBtn").getAttribute("value"), "purple");
  await save(); await textIncludes(page, "#vaultList", "Purple");
  await page.click("#vaultList button");
  await pickColor(page, "#vaultColorBtn", "");
  await textIncludes(page, "#vaultStatus", "Encrypted draft saved");
  await page.click("#vaultLock"); await unlock();
  await textIncludes(page, "#vaultStatus", "Recovered");
  assert.equal(await page.locator("#vaultColorBtn").getAttribute("value"), "");
  await save(); await page.waitForSelector("#vaultEditor", { state: "hidden" });
  assert.equal(await page.locator("#vaultList .color-badge").count(), 0);
  assert.ok(await page.locator("#vaultColorFilter").isHidden());
  await page.setViewportSize({ width: 320, height: 740 });
  await page.click("#vaultNew"); await page.fill("#vaultTitle", "Second example"); await page.fill("#vaultContent", "Separate.");
  await pickColor(page, "#vaultColorBtn", "orange");
  await save(); await page.waitForSelector("#vaultColorFilter");
  assert.ok(await page.locator("#vaultDialog").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.selectOption("#vaultColorFilter", "");
  assert.equal(await page.locator("#vaultList button").innerText(), "Private example");
  await page.selectOption("#vaultColorFilter", "orange");
  assert.equal(await page.locator("#vaultList button").count(), 1);
  await textIncludes(page, "#vaultList", "Second example");
  await page.click("#vaultLock");
  assert.equal(await page.locator("#vaultColorFilter option, #vaultList button").count(), 0);
  assert.ok(await page.locator("#colorFilterGroup").isHidden());
  assert.deepEqual(errors, []);
});

test("JSON import/export validates, deduplicates, and never replaces the library", async (t) => {
  const { server, page, errors } = await setup(t);
  const upload = async (value) => page.locator("#importFile").setInputFiles({ name: "prompts.json", mimeType: "application/json", buffer: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)) });
  await t.test("malformed and invalid imports preserve existing prompts", async () => {
    await upload("{"); await textIncludes(page, "#toastMessage", "valid JSON");
    await upload({ prompts: [null] }); await textIncludes(page, "#toastMessage", "prompt array");
    await upload({ prompts: [{ title: "Too long", content: "x".repeat(200001) }] }); await textIncludes(page, "#toastMessage", "size limits");
    assert.equal((await server.state()).store.prompts.length, 2);
  });
  await t.test("valid import previews count, cancels safely, and deduplicates within file", async () => {
    const prompt = { title: '<img src=x onerror="window.__xss=1">', content: "Literal <script>window.__xss=1</script>", tags: "#IMPORT, import", color: "teal" };
    await upload({ prompts: [prompt, prompt] }); await textIncludes(page, "#confirmMessage", "1 prompt"); await page.click("#confirmCancelBtn");
    assert.equal((await server.state()).store.prompts.length, 2);
    await upload({ prompts: [prompt, prompt] }); await saveAfter(page, () => page.click("#confirmAcceptBtn"));
    const state = await server.state(); assert.equal(state.store.prompts.length, 3); assert.deepEqual(state.store.prompts.find(p => p.title.startsWith("<img")).tags, ["import"]);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    await upload({ prompts: [prompt] }); await textIncludes(page, "#toastMessage", "No new prompts");
  });
  await t.test("export creates a complete round-trippable JSON download", async () => {
    await page.click("#settingsBtn");
    const downloadPromise = page.waitForEvent("download"); await page.click("#exportBtn"); const download = await downloadPromise;
    const exported = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.equal(exported.prompts.length, 3); assert.ok(exported.prompts.every(p => Array.isArray(p.versions)));
    assert.equal(exported.prompts.find(p => p.title.startsWith("<img")).color, "teal");
  });
  assert.deepEqual(errors, []);
});

test("save failure survives reload and recovers the durable local draft", async (t) => {
  const { server, page } = await setup(t);
  await edit(page, "two");
  await page.route("**/api/state", route => route.request().method() === "PUT" ? route.abort("failed") : route.continue());
  await page.fill("#contentInput", "My offline work must survive."); await textIncludes(page, "#saveState", "not saved");
  assert.notEqual((await server.state()).store.prompts.find(p => p.id === "two").content, "My offline work must survive.");
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith("promptKeeper.draft.")))));
  assert.deepEqual(draft.prompts.map(p => p.id), ["two"]);
  assert.deepEqual(draft.basePrompts.map(p => p.id), ["two"]);
  const current = await server.state();
  const independent = { ...current.store.prompts[0], notes: "Other window" };
  const updated = await fetch(server.base + "/api/state", { method: "PUT", headers: mutationHeaders(current), body: JSON.stringify({ changes: [independent] }) });
  assert.equal(updated.status, 200);
  await page.unroute("**/api/state"); await page.reload(); await page.waitForSelector("#recoveryBanner:not([hidden])");
  await saveAfter(page, () => page.click("#recoverDraftBtn"));
  await page.reload(); await page.waitForSelector(".prompt-card");
  const { store } = await server.state();
  assert.equal(store.prompts.length, 2);
  assert.equal(store.prompts.find(p => p.id === "one").notes, "Other window");
  assert.equal(store.prompts.find(p => p.id === "two").content, "My offline work must survive.");
  assert.equal(await page.locator("#recoveryBanner").isHidden(), true);
});

test("two editing windows merge independent edits and preserve same-prompt conflicts", async (t) => {
  const { server, page, context } = await setup(t);
  const other = await context.newPage(); await other.goto(server.base); await other.waitForSelector(".prompt-card");
  await t.test("independent edits are merged instead of overwritten", async () => {
    await edit(page, "one"); await edit(other, "two");
    await page.fill("#notesInput", "First window note"); await saved(page);
    await other.fill("#notesInput", "Second window note"); await saved(other);
    const { store } = await server.state();
    assert.equal(store.prompts.find(p => p.id === "one").notes, "First window note");
    assert.equal(store.prompts.find(p => p.id === "two").notes, "Second window note");
  });
  await t.test("conflicting edits block overwrite, then keep both versions", async () => {
    await page.reload(); await other.reload(); await page.waitForSelector(".prompt-card"); await other.waitForSelector(".prompt-card");
    await edit(page, "one"); await edit(other, "one");
    await page.fill("#contentInput", "First writer wins the original."); await saved(page);
    await other.fill("#contentInput", "Second writer is preserved too."); await textIncludes(other, "#saveState", "conflict");
    assert.equal((await server.state()).store.prompts.find(p => p.id === "one").content, "First writer wins the original.");
    await saveAfter(other, () => other.click("#recoverDraftBtn"));
    const { store } = await server.state();
    assert.equal(store.prompts.find(p => p.id === "one").content, "First writer wins the original.");
    assert.ok(store.prompts.some(p => p.title.endsWith("(recovered)") && p.content === "Second writer is preserved too."));
  });
});

test("desktop, tablet, and mobile layouts preserve navigation and content", async (t) => {
  const { page, errors } = await setup(t);
  for (const [name, width, height] of [["desktop", 1440, 1000], ["tablet", 820, 1180], ["mobile", 390, 844], ["small-mobile", 320, 740]]) {
    await t.test(`${name} has no horizontal overflow`, async () => {
      await page.setViewportSize({ width, height });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(evidence, `${name}.png`) });
      if (width <= 760) {
        assert.equal(await page.locator(".detail-panel").isVisible(), false);
        await page.click("#mobileFiltersBtn"); assert.equal(await page.locator("#packFilterGroup").isVisible(), true); await page.click("#mobileFiltersBtn");
        await page.locator('[data-prompt-id="one"] .card-select').click(); assert.equal(await page.locator("#useTitle").isVisible(), true); assert.equal(await page.locator(".library-panel").isVisible(), false);
        await page.screenshot({ path: path.join(evidence, `${name}-detail.png`) });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.click("#backToLibraryBtn");
      }
    });
  }
  assert.deepEqual(errors, []);
});

test("compact controls keep readable fields, touch targets and correct input counts", async t => {
  const { page } = await setup(t, { prompts: [{ ...fixtures[0], content: "{{company}}" }] });
  await page.setViewportSize({ width: 320, height: 740 });
  const size = selector => page.locator(selector).first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(await size("#searchInput") >= 16);
  assert.ok((await page.locator(".card-quick").first().boundingBox()).height >= 44);
  assert.ok(await page.getByRole("button", { name: "New prompt", exact: true }).isVisible());
  await page.locator(".card-select").click();
  assert.ok(await size("#var-company") >= 16);
  assert.equal(await page.locator("#previewStats").innerText(), "1 word");
  await page.fill("#var-company", "Two words");
  assert.equal(await page.locator("#previewStats").innerText(), "2 words");
  await page.click("#editToggleBtn");
  assert.ok(await size("#contentInput") >= 16);
  assert.equal(await page.locator("#promptBrief").innerText(), "1 word · 1 input");
  await page.click("#settingsBtn");
  assert.ok(await size("#appearanceMode") >= 16);
  assert.match(await page.locator("#settingsLibraryCount").innerText(), /^1 item, including Trash/);
  assert.equal(await page.locator("#settingsDialog").evaluate(el => el.scrollWidth > el.clientWidth), false);
});

test("local builder and CLI integrations use previews, confirmation, and real HTTP execution", async (t) => {
  const { page, server } = await setup(t);
  await page.locator('[data-prompt-id="two"] .card-select').click(); await page.locator("#toolsPanel > summary").click();
  await t.test("both shell commands copy with quoting intact", async () => {
    await page.fill("#cwdInput", "/tmp/a'b");
    await saveAfter(page, () => page.click("#copyCodexBtn")); const codex = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(codex, /codex exec/); assert.ok(codex.includes(process.platform === "win32" ? "a''b" : "'\"'\"'"));
    await saveAfter(page, () => page.click("#copyClaudeBtn")); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /claude --print/);
  });
  await t.test("builder can be previewed, cancelled, cleared, and applied", async () => {
    await page.locator("#builderPanel > summary").click(); await page.fill("#builderGoal", "Explain a decision"); await page.fill("#builderVars", "topic");
    await page.click("#builderDraftBtn"); await page.waitForSelector("#reviewDialog[open]"); await page.click("#reviewCancelBtn");
    await page.click("#builderClearBtn"); assert.equal(await page.inputValue("#builderGoal"), "");
    await page.fill("#builderGoal", "Explain a decision"); await page.click("#builderDraftBtn"); await page.click("#reviewApplyBtn"); await saved(page);
    assert.match(await page.inputValue("#contentInput"), /Goal: Explain a decision/);
    await page.click("#useModeBtn");
  });
  await t.test("Codex and Claude only execute after explicit confirmation", async () => {
    await page.fill("#cwdInput", server.directory);
    for (const [mode, expected] of [["#codexModeBtn", "codex"], ["#claudeModeBtn", "claude"]]) {
      await page.click(mode); await page.click("#runBtn"); await page.click("#confirmCancelBtn");
      assert.equal(await page.locator("#runOutput").isHidden(), expected === "codex");
      await page.click("#runBtn"); await page.click("#confirmAcceptBtn"); await textIncludes(page, "#runOutput", `"tool":"${expected}"`); await saved(page);
    }
    assert.ok((await server.state()).store.prompts.find(p => p.id === "two").useCount >= 2);
  });
});

test("large library is progressively rendered while search covers all prompts", async (t) => {
  const { page, server } = await setup(t);
  const state = await server.state();
  for (let i = 0; i < 130; i++) state.store.prompts.push({ ...state.store.prompts[1], id: `scale-${i}`, title: `Prompt ${i}` });
  const response = await fetch(`${server.base}/api/state`, { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(state.store) }); assert.equal(response.status, 200);
  await page.reload(); await page.waitForSelector(".prompt-card"); assert.equal(await page.locator(".prompt-card").count(), 60);
  await page.locator('[data-empty-action="more"]').click(); assert.equal(await page.locator(".prompt-card").count(), 120);
  await page.fill("#searchInput", "Prompt 129"); assert.equal(await page.locator(".prompt-card").count(), 1);
});

test("saves queue edits that arrive while an earlier save is in flight", async (t) => {
  const { page, server } = await setup(t);
  await edit(page, "two");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let first = true;
  await page.route("**/api/state", async route => {
    if (route.request().method() === "PUT" && first) { first = false; await gate; }
    await route.continue();
  });
  const firstRequest = page.waitForRequest(request => request.method() === "PUT");
  await page.fill("#contentInput", "The first edit."); await firstRequest;
  await page.fill("#contentInput", "The second edit must win."); release(); await saved(page);
  await page.reload(); await page.waitForSelector(".prompt-card");
  const final = (await server.state()).store.prompts.find(p => p.id === "two");
  assert.equal(final.content, "The second edit must win.");
  assert.equal(final.versions[0].content, "The first edit.");
  assert.equal(final.versions[1].content, "Explain this clearly. Do not invent facts.");
});

test("date added, last edit, and revisions persist and are visible outside editing", async (t) => {
  const { page, server } = await setup(t);
  await page.locator('[data-prompt-id="two"] .card-select').click();
  const original = (await server.state()).store.prompts.find(p => p.id === "two");
  await t.test("added and edited show full persisted timestamps", async () => {
    assert.equal(await page.locator("#addedAt").getAttribute("datetime"), original.createdAt);
    assert.equal(await page.locator("#editedAt").getAttribute("datetime"), original.updatedAt);
    assert.match(await page.locator("#editedAt").innerText(), /2026/);
    await saveAfter(page, () => page.click("#copyPromptBtn"));
    assert.equal((await server.state()).store.prompts.find(p => p.id === "two").updatedAt, original.updatedAt);
    await page.click("#favoriteBtn"); await saved(page);
    assert.equal((await server.state()).store.prompts.find(p => p.id === "two").updatedAt, original.updatedAt);
  });
  await t.test("organization-only edits create a revision without changing date added", async () => {
    await edit(page); await page.fill("#collectionInput", "My research"); await saved(page);
    await page.fill("#notesInput", "Context to preserve in history"); await saved(page);
    await page.click("#useModeBtn");
    const edited = (await server.state()).store.prompts.find(p => p.id === "two");
    assert.equal(edited.createdAt, original.createdAt); assert.notEqual(edited.updatedAt, original.updatedAt);
    assert.ok(edited.versions.length >= 2);
    assert.equal(await page.locator("#editedAt").getAttribute("datetime"), edited.updatedAt);
    await page.locator("#historyPanel > summary").click(); assert.ok(await page.locator(".version-row").count() >= 2);
    assert.ok(await page.locator(".version-row > div > time").first().getAttribute("datetime"));
    await page.reload(); await page.waitForSelector(".prompt-card");
    assert.equal(await page.locator("#addedAt").getAttribute("datetime"), original.createdAt);
    await page.locator("#historyPanel > summary").click(); assert.ok(await page.locator(".version-row").count() >= 2);
  });
  await t.test("restoring preserves creation date and records the new edit timestamp", async () => {
    const before = (await server.state()).store.prompts.find(p => p.id === "two");
    await page.locator(".version-row:visible").last().locator("button").click(); await saveAfter(page, () => page.click("#compareRestoreBtn"));
    const restored = (await server.state()).store.prompts.find(p => p.id === "two");
    assert.equal(restored.createdAt, original.createdAt); assert.notEqual(restored.updatedAt, before.updatedAt);
    assert.equal(restored.collection, original.collection);
    assert.ok(restored.versions.some(v => v.notes === "Context to preserve in history"));
  });
  await t.test("manual checkpoints, export, and re-import retain all history and dates", async () => {
    await page.click("#saveVersionBtn"); await saved(page);
    const checkpoint = (await server.state()).store.prompts.find(p => p.id === "two");
    await page.click("#settingsBtn"); const downloadPromise = page.waitForEvent("download"); await page.click("#exportBtn");
    const exported = JSON.parse(await readFile(await (await downloadPromise).path(), "utf8")); await page.click("#settingsCloseBtn");
    const row = exported.prompts.find(p => p.id === "two"); row.title = "Imported with history";
    await page.locator("#importFile").setInputFiles({ name: "history.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ prompts: [row] })) });
    await saveAfter(page, () => page.click("#confirmAcceptBtn"));
    const imported = (await server.state()).store.prompts.find(p => p.title === "Imported with history");
    assert.equal(imported.createdAt, checkpoint.createdAt); assert.equal(imported.updatedAt, checkpoint.updatedAt);
    assert.equal(imported.versions.length, checkpoint.versions.length);
    assert.deepEqual(imported.versions.map(v => v.updatedAt), checkpoint.versions.map(v => v.updatedAt));
  });
});

test("missing CLI and repeat load errors remain usable, without unhandled exceptions", async (t) => {
  const { page, server, context } = await setup(t, { tools: false });
  await page.locator('[data-prompt-id="two"] .card-select').click(); await page.locator("#toolsPanel > summary").click();
  assert.equal(await page.locator("#runBtn").isDisabled(), true);
  assert.match(await page.locator("#toolStatus").innerText(), /not installed/);
  const broken = await context.newPage(); const errors = []; broken.on("pageerror", e => errors.push(e.message));
  await broken.route("**/api/state", route => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"test failure"}' }));
  await broken.goto(server.base); await textIncludes(broken, "#saveState", "Load failed");
  await broken.click("#retrySaveBtn"); await textIncludes(broken, "#saveState", "Load failed");
  await broken.unroute("**/api/state"); await broken.click("#retrySaveBtn"); await broken.waitForSelector(".prompt-card");
  assert.deepEqual(errors, []);
});

test("revision comparison previews every editable field before a reversible restore", async (t) => {
  const { page, server, errors, external } = await setup(t, { audit: true });
  const state = await server.state(), prompt = state.store.prompts.find(p => p.id === "two");
  Object.assign(prompt, { title: "Research brief", content: "Write a concise summary.\nUse verified sources.\nEnd with three bullets.", collection: "Research", tags: ["research", "weekly"], notes: "Cite every source." });
  const original = { ...prompt, tags: [...prompt.tags] };
  prompt.versions = [
    { ...original, id: "compare-target", label: "Before simplifying", title: "Research memo", content: "Write a detailed summary.\nUse verified sources.\nEnd with five bullets.", collection: "Writing", tags: ["writing", "weekly"], notes: "", createdAt: prompt.createdAt },
    { ...original, id: "compare-identical", label: "Identical checkpoint" },
    { ...original, id: "compare-spaces", label: "Whitespace checkpoint", content: original.content.replace("a concise", "a  concise") },
    { ...original, id: "compare-html", label: "Literal HTML", content: '<img src=x onerror="window.injected=true">\n<script>window.injected=true</script>' },
    { ...original, id: "compare-large", label: "Large replacement", content: "completely different text ".repeat(7000) },
  ];
  assert.equal((await fetch(`${server.base}/api/state`, { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(state.store) })).status, 200);
  await page.reload(); await page.waitForSelector(".prompt-card"); await page.locator('[data-prompt-id="two"] .card-select').click();
  await page.locator("#historyPanel > summary").click();
  const open = () => page.click('[data-compare-version-id="compare-target"]');
  await t.test("all changed fields, word highlights, clear direction, and cancel are non-destructive", async () => {
    const before = await server.state();
    await open();
    assert.equal(await page.locator("#compareDialog").isVisible(), true);
    assert.equal(await page.locator("#compareSummary").innerText(), "5 of 5 fields changed");
    assert.deepEqual(await page.locator("[data-diff-field]").evaluateAll(nodes => nodes.map(n => n.dataset.diffField)), ["title", "content", "collection", "tags", "notes"]);
    assert.match(await page.locator('[data-diff-field="content"] del').allTextContents().then(t => t.join(" ")), /concise.*three/);
    assert.match(await page.locator('[data-diff-field="content"] ins').allTextContents().then(t => t.join(" ")), /detailed.*five/);
    assert.match(await page.locator('[data-diff-field="notes"]').innerText(), /Cite every source.*Empty/s);
    assert.match(await page.locator("#compareCurrentDate").innerText(), /Last edited/);
    assert.match(await page.locator("#compareSavedDate").innerText(), /Saved.*2026/);
    await page.keyboard.press("Control+n"); assert.equal(await page.locator("#captureDialog").isVisible(), false);
    await page.keyboard.press("Control+Enter");
    await page.click("#compareCancelBtn");
    assert.deepEqual((await server.state()).store, before.store);
    await open(); await page.keyboard.press("Escape"); assert.equal(await page.locator("#compareDialog").isVisible(), false);
  });
  await t.test("identical revisions disable restore and unchanged fields are optional", async () => {
    await open(); await page.selectOption("#compareVersionSelect", "compare-identical");
    assert.match(await page.locator("#compareSummary").innerText(), /No differences/);
    assert.equal(await page.locator("#compareRestoreBtn").isDisabled(), true);
    assert.equal(await page.locator("#compareFields").isHidden(), true);
    await page.check("#compareUnchanged"); assert.equal(await page.locator("[data-diff-field]").count(), 5);
    assert.equal(await page.locator("#compareFields ins, #compareFields del").count(), 0);
    await page.uncheck("#compareUnchanged"); await page.selectOption("#compareVersionSelect", "compare-spaces");
    assert.equal(await page.locator("[data-diff-field]").count(), 1);
    assert.ok(await page.locator(".diff-whitespace").count());
    assert.equal(await page.locator("#compareRestoreBtn").isDisabled(), false);
  });
  await t.test("arbitrary markup is literal and large replacements remain complete", async () => {
    await page.selectOption("#compareVersionSelect", "compare-html");
    assert.match(await page.locator('[aria-label="Prompt: after restore"]').innerText(), /<img src=x onerror=/);
    assert.equal(await page.locator("#compareFields img, #compareFields script").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    await page.selectOption("#compareVersionSelect", "compare-large");
    assert.equal((await page.locator('[aria-label="Prompt: after restore"]').textContent()).length, "completely different text ".repeat(7000).length);
    await page.selectOption("#compareVersionSelect", "compare-target");
  });
  await t.test("desktop and narrow screens remain scrollable with reachable actions", async () => {
    const axePath = process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js");
    await page.addScriptTag({ path: axePath });
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
      await page.setViewportSize(viewport);
      assert.equal(await page.locator("#compareDialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
      const footer = await page.locator("#compareRestoreBtn").boundingBox();
      assert.ok(footer.y >= 0 && footer.y + footer.height <= viewport.height);
      const violations = await page.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } })).violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) })));
      assert.deepEqual(violations, []);
      await page.screenshot({ path: path.join(evidence, `comparison-${viewport.width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await t.test("a changed prompt must be reviewed again before restoring", async () => {
    await saveAfter(page, () => page.evaluate(() => {
      const input = document.querySelector("#notesInput"); input.value = "New context while reviewing"; input.dispatchEvent(new Event("input", { bubbles: true }));
    }));
    await page.click("#compareRestoreBtn");
    assert.equal(await page.locator("#compareDialog").isVisible(), true);
    assert.match(await page.locator("#compareNotice").innerText(), /changed while you were comparing/);
    assert.equal((await server.state()).store.prompts.find(p => p.id === "two").notes, "New context while reviewing");
    const before = (await server.state()).store.prompts.find(p => p.id === "two");
    await saveAfter(page, () => page.click("#compareRestoreBtn"));
    const restored = (await server.state()).store.prompts.find(p => p.id === "two");
    for (const key of ["title", "content", "collection", "tags", "notes"]) assert.deepEqual(restored[key], prompt.versions[0][key]);
    assert.equal(restored.createdAt, before.createdAt);
    assert.ok(restored.versions.some(version => version.notes === before.notes && version.content === before.content));
    await page.reload(); await page.waitForSelector(".prompt-card");
    assert.equal(await page.locator("#useTitle").innerText(), "Research memo");
    assert.equal((await server.state()).store.prompts.find(p => p.id === "two").content, restored.content);
  });
  await t.test("Trash permits comparison but never restores a revision", async () => {
    await page.locator("#promptMenu > summary").click(); await page.click("#deleteBtn"); await saved(page);
    await page.locator('[data-view="trash"]').click();
    if (!await page.locator("#historyPanel").evaluate(el => el.open)) await page.locator("#historyPanel > summary").click();
    await page.click('[data-compare-version-id="compare-identical"]');
    assert.equal(await page.locator("#compareRestoreBtn").isDisabled(), true);
    assert.match(await page.locator("#compareRestoreBtn").getAttribute("title"), /Trash/);
    await page.click("#compareCloseBtn");
  });
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
});

test("history pagination retains older revisions and clipboard failures do not count as use", async (t) => {
  const { page, server, errors } = await setup(t);
  const state = await server.state(), prompt = state.store.prompts.find(p => p.id === "two");
  prompt.versions = Array.from({ length: 100 }, (_, index) => ({ id: `older-${index}`, label: `Revision ${index + 1}`, title: prompt.title, content: `Saved text ${index}`, collection: prompt.collection, tags: prompt.tags, notes: "Historical note", createdAt: prompt.createdAt, updatedAt: prompt.updatedAt }));
  assert.equal((await fetch(`${server.base}/api/state`, { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify(state.store) })).status, 200);
  await page.reload(); await page.waitForSelector(".prompt-card"); await page.locator('[data-prompt-id="two"] .card-select').click();
  await page.locator("#historyPanel > summary").click(); assert.equal(await page.locator(".version-row").count(), 10); assert.equal(await page.locator("#versionCount").innerText(), "100");
  await page.click("[data-more-versions]"); assert.equal(await page.locator(".version-row").count(), 20);
  await page.locator(".version-row details > summary").first().click(); assert.match(await page.locator(".revision-notes").first().innerText(), /Historical note/);
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } }); document.execCommand = () => false; });
  await page.click("#copyPromptBtn"); await textIncludes(page, "#toastMessage", "Copy failed");
  assert.equal((await server.state()).store.prompts.find(p => p.id === "two").useCount, 0); assert.deepEqual(errors, []);
});

test("automated accessibility checks cover library, editor, settings, and mobile", async (t) => {
  const { page } = await setup(t, { audit: true, prompts: [{ ...fixtures[0], color: "green" }, fixtures[1]] });
  const axePath = process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js");
  await page.addScriptTag({ path: axePath });
  const audit = async (label) => {
    const violations = await page.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } })).violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) })));
    assert.deepEqual(violations, [], `${label}: ${JSON.stringify(violations)}`);
  };
  await t.test("library use view", () => audit("use"));
  await page.click("#promptColorBtn");
  await t.test("color picker", () => audit("color picker"));
  await page.keyboard.press("Escape");
  await page.click("#editToggleBtn"); await t.test("editor", () => audit("edit"));
  await page.click("#settingsBtn"); await t.test("settings", () => audit("settings")); await page.click("#settingsCloseBtn");
  await page.setViewportSize({ width: 390, height: 844 }); await t.test("mobile", () => audit("mobile"));
});

test("the insert shortcut does not copy or run later while the extension is connecting", async t => {
  const { page, server } = await setup(t);
  await page.goto(server.base + "/?launcher=1&insert=test");
  await page.click('[data-launcher-id="two"]');
  await page.evaluate(() => navigator.clipboard.writeText("Keep this clipboard"));
  await page.keyboard.press("Control+Enter");
  await textIncludes(page, "#launcherMissing", "Wait for");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Keep this clipboard");
  await page.evaluate(() => document.dispatchEvent(new Event("promptKeeperInsertReady")));
  await textIncludes(page, "#launcherMissing", "Ready to insert");
  assert.equal((await server.state()).store.prompts.find(p=>p.id==="two").useCount, 0);
  await page.setViewportSize({width:320, height:740});
  assert.ok(await page.locator("#launcherPromptView").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.ok(await page.locator("#launcherInsertBtn").evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  await page.click("#launcherCopyBtn");
  await textIncludes(page, "#launcherMissing", "Copied");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), fixtures[1].content);
});

test("quick launcher searches, fills variables, copies, and supports keyboard and small screens", async t => {
  const { page, server, errors } = await setup(t, { audit: true });
  await page.keyboard.press("Control+k"); await page.waitForSelector("#launcherDialog[open]");
  assert.equal(await page.locator("#launcherSearch").evaluate(el => el === document.activeElement), true);
  await page.fill("#launcherSearch", "explanation"); await page.press("#launcherSearch", "Enter");
  assert.equal(await page.locator("#launcherPromptTitle").innerText(), "A clear explanation");
  await saveAfter(page, () => page.click("#launcherCopyBtn"));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Explain this clearly. Do not invent facts.");
  assert.equal((await server.state()).store.prompts.find(p => p.id === "two").useCount, 1);
  await page.click("#launcherBackBtn"); await page.fill("#launcherSearch", "company"); await page.press("#launcherSearch", "Enter");
  assert.equal(await page.locator("#launcherCopyBtn").isDisabled(), true);
  await page.fill('[data-launcher-var="company"]', "Acme"); await page.fill('[data-launcher-var="audience"]', "investors");
  assert.match(await page.locator("#launcherPreview").innerText(), /Research Acme for investors/);
  await saveAfter(page, () => page.locator("#launcherDialog").press("Control+Enter"));
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Research Acme for investors/);
  assert.match((await server.state()).store.prompts.find(p => p.id === "one").content, /\{\{company\}\}/);
  await page.click("#launcherBackBtn"); await page.fill("#launcherSearch", "no-such-prompt-836");
  assert.equal(await page.locator("#launcherResults [role=option]").count(), 0);
  assert.equal(await page.locator("#launcherStatus").innerText(), "No matching prompts");
  await page.fill("#launcherSearch", ""); await page.press("#launcherSearch", "ArrowDown");
  assert.equal(await page.locator("#launcherSearch").getAttribute("aria-activedescendant"), "launcher-result-1");
  await page.press("#launcherSearch", "ArrowUp");
  const axePath = process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js");
  await page.addScriptTag({ path: axePath });
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
    await page.setViewportSize(viewport);
    assert.equal(await page.locator("#launcherDialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    const violations = await page.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } })).violations.map(v => v.id));
    assert.deepEqual(violations, []);
    await page.screenshot({ path: path.join(evidence, `launcher-${viewport.width}.png`) });
  }
  await page.keyboard.press("Escape"); assert.equal(await page.locator("#launcherDialog").isVisible(), false);
  await page.goto(`${server.base}/?launcher=1`); await page.waitForSelector("#launcherDialog[open]");
  assert.equal(await page.locator("#app").isVisible(), false);
  await page.fill("#launcherSearch", "explanation"); await page.press("#launcherSearch", "Enter");
  await page.evaluate(() => { window.bridgeMessages = []; window.webkit = { messageHandlers: { promptKeeper: { postMessage: message => { window.bridgeMessages.push(message.type); if (message.type === "copy") window.dispatchEvent(new CustomEvent("promptKeeperCopy", { detail: { requestId: message.requestId, ok: true } })); } } } }; });
  await saveAfter(page, () => page.click("#launcherCopyBtn"));
  assert.deepEqual(await page.evaluate(() => window.bridgeMessages), ["copy", "dismiss"]);
  assert.deepEqual(errors, []);
});

test("dated backup review and restore keep newer prompts recoverable", async t => {
  const { page, server, errors } = await setup(t, { audit: true });
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn");
  await textIncludes(page, "#backupsStatus", "Last backup");
  const made = page.waitForResponse(r => r.url().endsWith("/api/backups") && r.request().method() === "POST" && r.status() === 201);
  await page.click("#backupNowBtn"); const backup = (await (await made).json()).backup;
  await textIncludes(page, "#backupsList", "Manual backup"); await page.click("#backupsCloseBtn");
  await edit(page, "one"); await saveAfter(page, () => page.fill("#titleInput", "Changed after backup"));
  await createPrompt(page, "Newer prompt", "Keep this newer prompt safely."); await saved(page);
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn");
  await page.locator(`[data-review-backup="${backup.id}"]`).click();
  await textIncludes(page, "#backupReviewSummary", "1 changed");
  assert.match(await page.locator("#backupReviewSummary").innerText(), /1 moved to Trash/);
  assert.match(await page.locator("#backupReviewPrompts").innerText(), /Company brief.*Change.*Newer prompt.*Move to Trash/s);
  await page.screenshot({ path: path.join(evidence, "backup-review.png") });
  const before = await server.state(); await page.click("#backupsCloseBtn"); assert.deepEqual((await server.state()).store, before.store);
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn"); await page.locator(`[data-review-backup="${backup.id}"]`).click();
  const restored = page.waitForResponse(r => r.url().endsWith("/restore") && r.request().method() === "POST");
  await page.click("#restoreBackupBtn"); assert.equal((await restored).status(), 200);
  await page.waitForSelector("#backupsDialog", { state: "hidden" });
  const after = await server.state();
  assert.equal(after.store.prompts.find(p => p.id === "one").title, "Company brief");
  assert.ok(after.store.prompts.find(p => p.title === "Newer prompt").deletedAt);
  assert.ok(after.store.prompts.find(p => p.id === "one").versions.some(v => v.title === "Changed after backup"));
  await page.reload(); await page.waitForSelector(".prompt-card");
  assert.equal((await server.state()).store.prompts.length, 3); assert.deepEqual(errors, []);
});

test("backup recovery works even when the normal library cannot load", async t => {
  const { page, server } = await setup(t);
  const state = await server.state();
  const backup = (await (await fetch(`${server.base}/api/backups`, { method: "POST", headers: mutationHeaders(state), body: "{}" })).json()).backup;
  const db = new DatabaseSync(path.join(server.data, "library.sqlite")); db.prepare("UPDATE prompts SET payload=? WHERE id='one'").run("{broken"); db.close();
  await page.reload(); await textIncludes(page, "#saveState", "Load failed");
  assert.equal(await page.locator("#newPromptBtn").isDisabled(), true);
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn"); await page.locator(`[data-review-backup="${backup.id}"]`).click();
  await page.waitForSelector("#backupReviewView", { state: "visible" });
  assert.match(await page.locator("#backupRestoreSafety").innerText(), /damaged database will be preserved/);
  await page.click("#restoreBackupBtn"); await page.waitForSelector("#backupsDialog", { state: "hidden" }); await page.waitForSelector(".prompt-card");
  assert.deepEqual((await server.state()).store, state.store);
});

test("editing sessions group checkpoints without deleting or inflating save payloads", async t => {
  const { page, server } = await setup(t);
  const bodies = [];
  page.on("request", request => { if (request.url().endsWith("/api/state") && request.method() === "PUT") bodies.push(request.postDataJSON()); });
  await edit(page, "two");
  await saveAfter(page, () => page.fill("#contentInput", "First persisted edit"));
  await saveAfter(page, () => page.fill("#notesInput", "Second persisted edit"));
  const current = (await server.state()).store.prompts.find(p => p.id === "two");
  assert.ok(current.versions.length >= 2);
  assert.equal(new Set(current.versions.map(v => v.sessionId)).size, 1);
  assert.equal(bodies.at(-1).changes.length, 1); assert.equal(bodies.at(-1).changes[0].versions.length, 0);
  await page.locator("#historyPanel > summary").click();
  assert.equal(await page.locator(".history-session").count(), 1);
  assert.equal(await page.locator(".version-row:visible").count(), 1);
  await page.locator(".session-checkpoints > summary").click();
  assert.equal(await page.locator(".version-row:visible").count(), current.versions.length);
  await page.locator(".version-row:visible [data-compare-version-id]").last().click();
  assert.equal(await page.locator("#compareDialog").isVisible(), true);
});

test("native export waits for an actual save acknowledgement and respects cancellation", async t => {
  const { page } = await setup(t);
  await page.evaluate(() => {
    window.exportStatus = "cancelled";
    window.exports = [];
    window.webkit = { messageHandlers: { promptKeeper: { postMessage: message => {
      if (message.type !== "export") return;
      window.exports.push({ filename: message.filename, count: JSON.parse(message.text).prompts.length });
      window.dispatchEvent(new CustomEvent("promptKeeperExport", { detail: { requestId: message.requestId, status: window.exportStatus } }));
    } } } };
  });
  await page.click("#settingsBtn"); await page.click("#exportBtn");
  assert.notEqual(await page.locator("#toastMessage").textContent(), "Library exported");
  await page.evaluate(() => { window.exportStatus = "saved"; }); await page.click("#exportBtn");
  await textIncludes(page, "#toastMessage", "Library exported");
  const exports = await page.evaluate(() => window.exports);
  assert.equal(exports.length, 2); assert.equal(exports[0].count, 2); assert.match(exports[0].filename, /^prompt-keeper-\d{4}-\d{2}-\d{2}\.json$/);
});

test("a delayed native refresh cannot replace an edit saved in the meantime", async t => {
  const { page, server } = await setup(t);
  const old = await server.state();
  await edit(page, "two");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/state", async route => {
    if (route.request().method() !== "GET") return route.continue();
    await gate;
    await route.fulfill({ json: old });
  });
  const refresh = page.waitForRequest(r => r.url().endsWith("/api/state") && r.method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("promptKeeperLibraryShown", { detail: { promptId: "one" } })));
  assert.equal((await refresh).headers()["if-none-match"], old.revision);
  await saveAfter(page, () => page.fill("#contentInput", "This edit came after the refresh."));
  const finished = page.waitForEvent("requestfinished", r => r.url().endsWith("/api/state") && r.method() === "GET");
  release();
  await finished;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await page.locator("#contentInput").isVisible(), true);
  await page.click("#useModeBtn");
  assert.equal(await page.locator("#renderedPrompt").innerText(), "This edit came after the refresh.");
});

test("native library handoff refreshes new prompts after a prior launcher selection", async t => {
  const { page, server } = await setup(t);
  await page.click("#quickLaunchBtn"); await page.locator('[data-launcher-id="two"]').click(); await page.click("#launcherCloseBtn");
  const state = await server.state();
  const prompt = { ...state.store.prompts[1], id: "native-new", title: "New native handoff", versions: [] };
  const response = await fetch(`${server.base}/api/state`, { method: "PUT", headers: mutationHeaders(state), body: JSON.stringify({ changes: [prompt] }) });
  assert.equal(response.status, 200);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("promptKeeperLibraryShown", { detail: { promptId: "native-new" } })));
  await textIncludes(page, "#useTitle", "New native handoff");
});

test("appearance follows the system or a saved override across windows", async t => {
  const { context, page, server } = await setup(t, { audit: true });
  const scheme = (tab, name) => tab.waitForFunction(value => document.documentElement.dataset.theme === value, name);
  await page.emulateMedia({ colorScheme: "dark" });
  await scheme(page, "dark");
  const launcher = await context.newPage();
  await launcher.goto(server.base + "/?launcher=1");
  await page.click("#settingsBtn");
  assert.equal(await page.getByLabel("Appearance").inputValue(), "system");
  await page.selectOption("#appearanceMode", "day"); await scheme(page, "day"); await scheme(launcher, "day");
  await page.selectOption("#appearanceMode", "dark"); await scheme(launcher, "dark");
  await page.emulateMedia({ colorScheme: "light" }); await page.reload(); await scheme(page, "dark");
  await page.screenshot({ path: path.join(evidence, "01-dark-library.png") });
  await page.click("#settingsBtn");
  assert.equal(await page.getByLabel("Appearance").inputValue(), "dark");
  await page.screenshot({ path: path.join(evidence, "02-dark-settings.png") });
  await page.addScriptTag({ path: process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js") });
  assert.deepEqual(await page.evaluate(async () => (await axe.run({ runOnly: ["color-contrast", "label"] })).violations.map(v => v.id)), []);
  await page.selectOption("#appearanceMode", "system"); await scheme(page, "day");
  await page.emulateMedia({ colorScheme: "dark" }); await scheme(page, "dark");
});

test("vault visibility buttons preserve typing and mask each new credential screen", async t => {
  const { page, server } = await setup(t);
  await page.click("#privatePromptsBtn");
  const password = page.locator("#vaultSecret"), confirmation = page.locator("#vaultConfirm");
  const eye = name => page.getByRole("button", { name, exact: true });
  await password.fill("ac");
  await password.evaluate(field => field.setSelectionRange(1, 1));
  await eye("Show password").click();
  assert.equal(await password.getAttribute("type"), "text");
  assert.equal(await confirmation.getAttribute("type"), "password");
  assert.equal(await eye("Hide password").locator("svg:visible").getAttribute("data-lucide"), "eye-off");
  await page.keyboard.type("b");
  assert.equal(await password.inputValue(), "abc");
  await eye("Hide password").click();
  assert.equal(await eye("Show password").locator("svg:visible").getAttribute("data-lucide"), "eye");
  await confirmation.fill("abc");
  await eye("Show password confirmation").press("Space");
  assert.equal(await confirmation.getAttribute("type"), "text");
  assert.equal(await password.getAttribute("type"), "password");
  assert.equal(await eye("Hide password confirmation").evaluate(button => button === document.activeElement), true);
  await page.selectOption("#vaultMethod", "pin");
  assert.equal(await confirmation.getAttribute("type"), "password");
  assert.equal(await confirmation.inputValue(), "");
  await eye("Show PIN").click();
  await page.selectOption("#vaultMethod", "password");
  await page.click("#vaultSubmit");
  assert.equal(await password.evaluate(field => field.validity.valueMissing), true);
  assert.equal((await (await fetch(server.base + "/api/vault")).json()).vault, null);
  await password.fill("x"); await confirmation.fill("x");
  await eye("Show password").click(); await page.click("#vaultSubmit");
  await page.click("#vaultLock"); await page.click("#privatePromptsBtn");
  await eye("Show password").waitFor();
  assert.equal(await password.getAttribute("type"), "password");
  assert.equal(await password.inputValue(), "");
  await password.fill("x"); await eye("Show password").click(); await page.click("#vaultSubmit");
  await page.locator("#vaultWorkspace").waitFor();
});

test("private password vault locks, persists, and stays out of regular data", async t => {
  const { page, server, errors } = await setup(t, { audit: true });
  await page.emulateMedia({ colorScheme: "dark" });
  const secret = "a long test password", name = "Unlisted vault entry", body = "Confidential text for this isolated fixture.";
  await page.click("#privatePromptsBtn");
  await page.fill("#vaultSecret", secret); await page.fill("#vaultConfirm", "different value");
  await page.click("#vaultSubmit"); await textIncludes(page, "#vaultStatus", "must match");
  await page.fill("#vaultConfirm", secret); await page.click("#vaultSubmit");
  await page.click("#vaultNew"); await page.fill("#vaultTitle", name); await page.fill("#vaultContent", body);
  await page.getByRole("button", { name: "Save private prompt" }).click();
  await page.locator("#vaultList button").waitFor();
  await page.click("#vaultList button"); assert.equal(await page.inputValue("#vaultContent"), body);
  await page.fill("#vaultContent", body + " Updated."); await page.getByRole("button", { name: "Save private prompt" }).click();
  await textIncludes(page, "#vaultStatus", "saved");
  await page.click("#vaultLock");
  assert.equal(await page.inputValue("#vaultContent"), ""); assert.equal(await page.locator("#vaultList").textContent(), "");
  await page.reload();
  await page.waitForSelector("#app:not([inert])");
  await page.fill("#searchInput", name); assert.equal(await page.locator(".prompt-card").count(), 0);
  const record = await (await fetch(server.base + "/api/vault")).json();
  const state = await server.state();
  for (const str of [name, body, secret]) {
    assert.ok(!JSON.stringify(state).includes(str)); assert.ok(!JSON.stringify(record).includes(str));
    assert.ok(!(await readFile(path.join(server.data, "private.sqlite"))).includes(Buffer.from(str)));
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(str));
  }
  const backup = await (await fetch(server.base + "/api/backups", { method: "POST", headers: mutationHeaders(state), body: "{}" })).json();
  const { gunzipSync } = await import("node:zlib");
  assert.ok(!gunzipSync(await readFile(path.join(server.data, "backups", backup.backup.id))).toString().includes(name));
  await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", "incorrect password"); await page.click("#vaultSubmit");
  await textIncludes(page, "#vaultStatus", "Could not unlock"); assert.equal(await page.locator("#vaultWorkspace").isVisible(), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(evidence, "03-mobile-locked-vault.png") });
  await page.addScriptTag({ path: process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js") });
  assert.deepEqual(await page.evaluate(async () => (await axe.run({runOnly: ["color-contrast", "label"]})).violations.map(v => v.id)), []);
  await page.fill("#vaultSecret", secret); await page.click("#vaultSubmit"); await page.click("#vaultList button");
  assert.equal(await page.inputValue("#vaultContent"), body + " Updated.");
  await page.screenshot({ path: path.join(evidence, "04-mobile-private-editor.png") });
  await page.clock.install();
  await page.check("#clearPrivateClipboard"); await page.click("#vaultCopy");
  await textIncludes(page, "#vaultStatus", "Private prompt copied");
  await page.evaluate(() => navigator.clipboard.writeText("Subsequent copy"));
  await page.clock.fastForward(61000);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Subsequent copy");
  await page.click("#vaultCopy");
  await page.waitForFunction(async () => await navigator.clipboard.readText() === document.querySelector("#vaultContent").value);
  await page.clock.fastForward(61000);
  await page.waitForFunction(async () => await navigator.clipboard.readText() === "");
  await page.click("#vaultTitle"); await page.clock.fastForward(300001);
  assert.equal(await page.locator("#vaultDialog").isVisible(), false); assert.equal(await page.inputValue("#vaultContent"), "");
  assert.deepEqual(errors, []);
});

test("private capture clears on cancellation or lock and preserves an earlier encrypted draft", async t => {
  const { page, server, errors, external } = await setup(t, { audit:true });
  const original = (await server.state()).store;
  const title = "Isolated selection", body = "  Private material\nPreserve the indent.\n";
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("promptKeeper.privateDraft.")));
  await page.click("#newPromptBtn");
  await page.fill("#captureContent", fixtures[0].content);
  await textIncludes(page, "#similarText", "Already saved");
  await page.setViewportSize({width:612, height:470});
  await page.selectOption("#captureType","private");
  assert.equal(await page.locator("#similarNotice").isVisible(), false);
  assert.equal(await page.locator("#captureSave").innerText(), "Continue to Private");
  assert.ok(await page.locator("#captureDialog").evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await page.setViewportSize({width:1440, height:1000});
  await page.fill("#captureTitle", title);
  await page.fill("#captureContent", body);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("#captureContent").value);
  assert.equal(await page.inputValue("#captureTitle"), "");
  await startPrivateCapture(page, title, body);
  await page.waitForSelector("#vaultSecret");
  await page.evaluate(() => window.dispatchEvent(new Event("promptKeeperLockPrivate")));
  assert.equal(await page.isVisible("#vaultDialog"), false);
  assert.equal(await page.inputValue("#captureContent"), "");
  assert.deepEqual(await drafts(), []);
  assert.equal((await (await fetch(server.base+"/api/vault")).json()).vault, null);

  await page.click("#privatePromptsBtn");
  await page.fill("#vaultSecret", "test"); await page.fill("#vaultConfirm", "test"); await page.click("#vaultSubmit");
  await page.click("#vaultNew"); await page.fill("#vaultTitle", "Earlier draft"); await page.fill("#vaultContent", "Earlier edits");
  await page.click("#vaultLock");
  const [earlier] = await drafts();
  assert.ok(earlier);
  await startPrivateCapture(page, title, body);
  await page.fill("#vaultSecret", "wrong"); await page.click("#vaultSubmit");
  await textIncludes(page, "#vaultStatus", "Could not unlock");
  assert.equal(await page.inputValue("#vaultTitle"), "");
  await page.fill("#vaultSecret", "test"); await page.click("#vaultSubmit");
  await page.waitForSelector("#vaultEditor");
  await textIncludes(page, "#vaultStatus", "Encrypted draft saved");
  assert.equal(await page.inputValue("#vaultContent"), body);
  assert.equal(await page.locator("#vaultList").textContent(), "");
  assert.equal((await drafts()).length, 2);
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(title));
  await page.addScriptTag({path:process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js")});
  assert.deepEqual(await page.evaluate(async () => (await axe.run({runOnly:["color-contrast","label","button-name"]})).violations.map(v=>v.id)), []);
  await page.getByRole("button",{name:"Save private prompt"}).click();
  await textIncludes(page,"#vaultStatus","Private prompt saved");
  assert.deepEqual(await drafts(), [earlier]);
  await page.click("#vaultList [data-draft]");
  assert.equal(await page.inputValue("#vaultContent"), "Earlier edits");
  await page.click("#vaultLock");
  await startPrivateCapture(page, "Disposable selection", "Discard me");
  await page.fill("#vaultSecret", "test"); await page.click("#vaultSubmit");
  await page.click("#vaultDiscard"); await page.click("#confirmAcceptBtn");
  await textIncludes(page,"#vaultStatus","Draft discarded");
  assert.deepEqual(await drafts(), [earlier]);
  await page.click("#vaultLock");
  assert.deepEqual((await server.state()).store, original);
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
});

test("changing recovery credentials keeps vault contents and rejects stale writers", async t => {
  const { page, context, server } = await setup(t);
  const openVault = async (tab, password) => {
    await tab.click("#privatePromptsBtn"); await tab.fill("#vaultSecret", password);
    await tab.click("#vaultSubmit"); await tab.locator("#vaultWorkspace").waitFor();
  };
  await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", "a"); await page.fill("#vaultConfirm", "a");
  await page.click("#vaultSubmit"); await page.click("#vaultNew"); await page.fill("#vaultTitle", "Keep me");
  await page.fill("#vaultContent", "Existing text"); await page.getByRole("button", { name:"Save private prompt" }).click();
  await textIncludes(page,"#vaultStatus","saved");
  const read = async () => (await (await fetch(server.base + "/api/vault")).json()).vault;
  const original = await read();
  const other = await context.newPage(); await other.goto(server.base); await openVault(other,"a");
  await page.click("#vaultChangeCredential"); await page.fill("#vaultCurrent","wrong");
  await page.selectOption("#vaultMethod","pin"); await page.fill("#vaultSecret","14725836");
  await page.fill("#vaultConfirm","14725836"); await page.click("#vaultSubmit");
  await textIncludes(page,"#vaultStatus","didn’t match"); assert.deepEqual(await read(),original);
  await page.fill("#vaultCurrent","a"); await page.click("#vaultSubmit"); await textIncludes(page,"#vaultStatus","PIN changed");
  const changed = await read();
  assert.equal(changed.id, original.id); assert.deepEqual(changed.contents, original.contents);
  assert.equal(changed.method,"pin"); assert.notEqual(changed.salt,original.salt);
  await other.click("#vaultChangeCredential"); await other.fill("#vaultCurrent","a");
  await other.fill("#vaultSecret","b"); await other.fill("#vaultConfirm","b"); await other.click("#vaultSubmit");
  await textIncludes(other,"#vaultStatus","another window"); assert.deepEqual(await read(),changed);
  await page.click("#vaultLock"); await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret","a");
  await page.click("#vaultSubmit"); await textIncludes(page,"#vaultStatus","Could not unlock");
  await page.fill("#vaultSecret","14725836"); await page.click("#vaultSubmit"); await page.click("#vaultList button");
  assert.equal(await page.inputValue("#vaultContent"),"Existing text");
  await page.click("#vaultChangeCredential"); await page.fill("#vaultCurrent","14725836"); await page.selectOption("#vaultMethod","password");
  await page.fill("#vaultSecret","z"); await page.fill("#vaultConfirm","z"); await page.click("#vaultSubmit");
  await textIncludes(page,"#vaultStatus","Password changed"); await page.click("#vaultLock"); await openVault(page,"z");
});

test("PIN vault supports a user-verified platform passkey and PIN fallback", async t => {
  const { context, page, server } = await setup(t);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal",
    hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, hasHmacSecret: true,
  } });
  await page.goto(await server.browserUrl(server.base.replace("127.0.0.1", "localhost")));
  await page.click("#privatePromptsBtn"); await page.selectOption("#vaultMethod", "pin");
  await page.fill("#vaultSecret","14725836"); await page.fill("#vaultConfirm","14725836"); await page.click("#vaultSubmit");
  await page.locator("#vaultDeviceOffer").waitFor(); assert.equal(await page.locator("#vaultDeviceSetup").innerText(), "Use a passkey on this device");
  await page.click("#vaultDeviceSetup"); await textIncludes(page, "#vaultStatus", "Device unlock enabled");
  await page.click("#vaultChangeCredential"); await page.fill("#vaultCurrent","14725836");
  await page.fill("#vaultSecret","96385274"); await page.fill("#vaultConfirm","96385274"); await page.click("#vaultSubmit"); await textIncludes(page,"#vaultStatus","PIN changed");
  await page.click("#vaultLock");
  await startPrivateCapture(page, "Passkey capture", "Only after device verification.");
  await page.locator("#vaultDeviceUnlock").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "vaultDeviceUnlock"); await page.click("#vaultDeviceUnlock");
  await page.locator("#vaultEditor").waitFor();
  assert.equal(await page.inputValue("#vaultContent"), "Only after device verification.");
  await page.getByRole("button", {name:"Save private prompt"}).click();
  await textIncludes(page, "#vaultStatus", "Private prompt saved");
  await page.click("#vaultLock"); await page.click("#privatePromptsBtn"); await page.click("#vaultDeviceUnlock");
  await textIncludes(page, "#vaultList", "Passkey capture");
  await page.click("#vaultDeviceSetup"); await textIncludes(page, "#vaultStatus", "disabled");
  await page.click("#vaultLock"); await page.click("#privatePromptsBtn"); await page.locator("#vaultSecret").waitFor();
  assert.equal(await page.locator("#vaultDeviceUnlock").isVisible(), false);
  await page.fill("#vaultSecret", "96385274"); await page.click("#vaultSubmit"); await page.locator("#vaultWorkspace").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("promptKeeperLockPrivate")));
  assert.equal(await page.locator("#vaultDialog").isVisible(), false);
});

test("plain prompts focus Copy and both chat setup entry points use the selected prompt", async t => {
  const { page } = await setup(t);
  await createPrompt(page, "Meeting brief", "Summarize the meeting.");
  assert.equal(await page.evaluate(() => document.activeElement.id), "copyPromptBtn");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.click("#useInChat");
  await textIncludes(page, "#chatTryPrompt", "Meeting brief");
  assert.doesNotMatch(await page.locator("#chatTryPrompt").innerText(), /fill its inputs/);
  await page.locator("#extensionInstall summary").click();
  assert.match(await page.getByRole("link",{name:"Download extension ZIP"}).getAttribute("href"), /Prompt-Keeper-Browser-Extension\.zip$/);
  await page.context().route("https://claude.ai/**", route => route.fulfill({body:"Test chat"}));
  await page.selectOption("#chatProvider","Claude");
  const [chat] = await Promise.all([page.waitForEvent("popup"), page.click("#copyOpenChat")]);
  await chat.waitForURL("https://claude.ai/new"); await chat.close();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),"Summarize the meeting.");
  await page.click("#copyMcpConfig");
  await textIncludes(page, "#connectStatus", "Copied.");
  const config = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.ok(config.mcpServers["prompt-keeper"]);
  assert.equal(await page.locator("#chatDialog").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement.id), "useInChat");
  await page.click("#settingsBtn"); await page.click("#chatSettings"); await page.click("#chatClose");
  assert.equal(await page.locator("#settingsDialog").isVisible(), true);
});

test("terminal commands are saved and copied literally in the library and launcher", async t => {
  const { page, server } = await setup(t);
  await page.click('[data-view="commands"]');
  await page.getByRole("button",{name:"Add Desktop Commander reconnect command"}).click(); await saved(page);
  assert.match(await page.locator("#renderedPrompt").innerText(), /^npx .*desktop-commander@latest remote$/);
  await page.click("#newPromptBtn");
  assert.equal(await page.inputValue("#captureType"),"command");
  const command = "  printf '%s\\n' '[A-Z]' '{{.Names}}'\n";
  const clipboardCommand = command.replaceAll("\n", EOL);
  await pickColor(page, "#captureColorBtn", "yellow");
  await page.fill("#captureTitle","Print literal examples"); await page.fill("#captureContent",command);
  await page.click("#captureSave"); await saved(page);
  assert.equal((await server.state()).store.prompts.find(p=>p.title==="Print literal examples").content, command);
  assert.equal(await page.locator("#variableSection").isHidden(),true);
  assert.equal(await page.locator("#toolsPanel").isHidden(),true);
  await saveAfter(page, () => page.getByRole("button",{name:"Copy command",exact:true}).click());
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),clipboardCommand);
  await page.click("#editToggleBtn"); await page.fill("#collectionInput", "Maintenance");
  await page.click("#useModeBtn"); await saved(page);
  assert.equal(await page.locator("#useTitle").innerText(), "Print literal examples");
  assert.equal(await page.locator("#variableSection").isVisible(), false);
  assert.equal((await server.state()).store.prompts.find(p => p.title === "Print literal examples").kind, "command");
  await page.reload(); await page.click("#quickLaunchBtn"); await page.fill("#launcherSearch","Print literal examples");
  assert.equal(await page.locator("#launcherResults .color-badge").innerText(), "Yellow");
  await page.locator("#launcherResults [role=option]").first().click();
  await textIncludes(page, "#launcherPromptCollection", "Yellow");
  assert.equal(await page.locator("#launcherVariables input").count(),0);
  await saveAfter(page, () => page.click("#launcherCopyBtn"));
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),clipboardCommand);
});

test("clearing a scoped search and opening a launcher result keep the intended item in view", async t => {
  const { page } = await setup(t);
  await page.click('[data-view="commands"]');
  await page.fill("#searchInput", "missing item"); await textIncludes(page, "#promptList", "No matching commands");
  await page.click('[data-empty-action="clear"]');
  assert.equal(await page.locator("#listTitle").innerText(), "Terminal commands");
  assert.equal(await page.evaluate(() => document.activeElement.id), "searchInput");
  await page.click('[data-view="favorites"]'); await page.fill("#searchInput", "missing item");
  await textIncludes(page, "#promptList", "No matching prompts"); await page.click("#resetFiltersBtn");
  assert.equal(await page.locator("#listTitle").innerText(), "Favorites");
  await page.click("#quickLaunchBtn"); await page.fill("#launcherSearch", "A clear explanation");
  await page.locator('[data-launcher-id="two"]').click(); await page.click("#launcherLibraryBtn");
  assert.equal(await page.locator("#useTitle").innerText(), "A clear explanation");
  await page.click('[data-view="foundry"]');
  await page.evaluate(() => navigator.clipboard.writeText("clipboard before shortcut"));
  await page.keyboard.press("Control+Enter");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "clipboard before shortcut");
  await page.goto(new URL("/?launcher=1", page.url()).href);
  await page.fill("#launcherSearch", "Company brief"); await page.locator('[data-launcher-id="one"]').click();
  await page.click("#launcherLibraryBtn"); await page.locator("#useTitle").waitFor();
  assert.equal(await page.locator("#useTitle").innerText(), "Company brief");
});

test("chat handoff focuses the first unfinished input and small settings keep every backup action inside the dialog", async t => {
  const { page } = await setup(t);
  await page.fill('[data-var="company"]', "Acme");
  await page.click("#useInChat"); await page.click("#copyOpenChat");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.var), "audience");
  assert.equal(await page.inputValue('[data-var="company"]'), "Acme");
  await page.click("#editToggleBtn"); await page.fill("#contentInput", ""); await page.click("#useModeBtn");
  await textIncludes(page, "#missingInputs", "Add prompt text in Edit");
  assert.equal(await page.locator("#useInChat").isDisabled(), true);
  await page.setViewportSize({width:320,height:640}); await page.click("#settingsBtn");
  assert.equal(await page.locator("#settingsDialog").evaluate(dialog => {
    const group = dialog.querySelector("#openBackupsBtn").parentElement;
    const bounds = group.getBoundingClientRect();
    return dialog.scrollWidth === dialog.clientWidth && [...group.children].every(button => {
      const r = button.getBoundingClientRect();
      return r.left >= bounds.left - 1 && r.right <= bounds.right + 1 && r.height >= 32;
    });
  }), true);
});

test("the installed version stays in the bottom-right corner across views and during library recovery", async t => {
  const { page, server } = await setup(t);
  const { version, build } = (await server.state()).meta.release;
  const label = page.locator("#appVersion");
  async function checkCorner() {
    await textIncludes(page, "#appVersion", `Version ${version}`);
    assert.equal(await label.innerText(), `Version ${version}`);
    assert.equal(await label.getAttribute("title"), `Version ${version} (build ${build})`);
    const box = await label.boundingBox(), size = page.viewportSize();
    assert.ok(box && box.height > 0);
    const right = size.width - box.x - box.width, bottom = size.height - box.y - box.height;
    assert.ok(right >= 0 && right <= 24 && bottom >= 0 && bottom <= 20, `Version inset: ${right}, ${bottom}`);
  }
  await checkCorner();
  await page.setViewportSize({ width: 320, height: 640 });
  await checkCorner();
  await page.locator('[data-prompt-id="one"] .card-select').click();
  await page.click("#editToggleBtn"); await page.click("#focusBtn");
  await checkCorner();
  await page.goto(server.base + "/?launcher=1");
  await page.locator("#launcherDialog[open]").waitFor(); await checkCorner();
  await page.locator('[data-launcher-id="one"]').click(); await checkCorner();
  await page.route("**/api/state", route => route.fulfill({ status:503, json:{} }));
  await page.goto(server.base);
  await page.locator("#recoveryBanner").waitFor(); await checkCorner();
});

test("settings reports installed release, available updates and an offline retry", async t => {
  const { page, server } = await setup(t);
  const { version, build } = (await server.state()).meta.release;
  await page.click("#settingsBtn");
  assert.equal(await page.locator("#installedVersion").innerText(), `Version ${version} (build ${build})`);
  let reply = {latest:"99.0.0",available:true};
  await page.route("**/api/update", route=> reply ? route.fulfill({json:reply}) : route.abort());
  await page.click("#checkUpdate"); await textIncludes(page,"#updateStatus","99.0.0");
  assert.equal(await page.locator("#appVersion").textContent(), `Version ${version}`);
  reply=null; await page.click("#checkUpdate"); await textIncludes(page,"#updateStatus","Try again");
  reply={available:false,latest:version}; await page.click("#checkUpdate"); await textIncludes(page,"#updateStatus","up to date");
});

test("encrypted private drafts survive idle lock, immediate native lock and reload", async t => {
  const { page, server, errors } = await setup(t);
  const password = "keep this test private", original = "The original sentence.", edited = original + " Add the new sentence.";
  const unlock = async () => {
    await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", password); await page.click("#vaultSubmit");
    await page.locator("#vaultWorkspace").waitFor();
  };
  await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", password);
  await page.fill("#vaultConfirm", password); await page.click("#vaultSubmit");
  await page.click("#vaultNew"); await page.fill("#vaultTitle", "Planning notes");
  await page.fill("#vaultContent", original); await page.getByRole("button", {name: "Save private prompt"}).click();
  await page.click("#vaultList button"); await page.clock.install();
  await page.fill("#vaultContent", edited);
  assert.doesNotMatch(await page.locator("#vaultStatus").innerText(), /Private prompt saved/);
  await textIncludes(page, "#vaultStatus", "Encrypted draft saved");
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(edited));
  assert.ok(!JSON.stringify(await (await fetch(server.base + "/api/vault")).json()).includes(edited));
  await page.clock.fastForward(300001);
  assert.equal(await page.locator("#vaultDialog").isVisible(), false);
  assert.equal(await page.inputValue("#vaultContent"), "");
  await unlock(); await textIncludes(page, "#vaultStatus", "Recovered");
  assert.equal(await page.inputValue("#vaultContent"), edited);
  await page.getByRole("button", {name: "Save private prompt"}).click();
  await page.click("#vaultNew"); await page.fill("#vaultContent", "An unfinished prompt without a name.");
  await page.evaluate(() => window.dispatchEvent(new Event("promptKeeperLockPrivate")));
  await page.reload(); await unlock();
  await textIncludes(page, "#vaultStatus", "Recovered");
  assert.equal(await page.inputValue("#vaultContent"), "An unfinished prompt without a name.");
  await page.click("#vaultDiscard"); await page.click("#confirmAcceptBtn");
  await page.click("#vaultLock"); await unlock();
  assert.equal(await page.locator("#vaultEditor").isVisible(), false);
  await page.click("#vaultList button"); assert.equal(await page.inputValue("#vaultContent"), edited);
  assert.deepEqual(errors, []);
});

test("encrypted backup verifies its password, merges without overwriting, and restores on a fresh device", async t => {
  const { page, server, context } = await setup(t);
  const secret = "ø", first = "Earlier private text", latest = "Latest private text";
  await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", secret); await page.fill("#vaultConfirm", secret);
  await page.click("#vaultSubmit"); await page.click("#vaultNew"); await page.fill("#vaultTitle", "Private review");
  await pickColor(page, "#vaultColorBtn", "orange");
  await page.fill("#vaultContent", first); await page.getByRole("button", {name:"Save private prompt"}).click();
  await page.click("#vaultBackupOptions summary");
  const downloading = page.waitForEvent("download"); await page.click("#vaultBackup");
  const download = await downloading;
  const buffer = await readFile(await download.path());
  const exported = JSON.parse(buffer);
  assert.match(download.suggestedFilename(), /^prompt-keeper-private-.*\.json$/);
  assert.equal(exported.format, "prompt-keeper-private-vault");
  for (const value of [secret, first, "Private review", '"color"']) assert.ok(!buffer.toString().includes(value));
  const file = {name:"vault.json",mimeType:"application/json",buffer};
  const pick = async (p, selector, backup = file) => {
    const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click(selector)]); await chooser.setFiles(backup);
  };
  await page.click("#vaultList button"); await page.fill("#vaultContent", latest);
  await page.getByRole("button",{name:"Save private prompt"}).click();
  await pick(page, "#vaultRestore", { ...file, buffer:Buffer.from('{"prompts":[]}') });
  await textIncludes(page,"#vaultStatus","Choose an encrypted");
  await pick(page, "#vaultRestore"); await page.fill("#vaultSecret","incorrect credential");
  await page.getByRole("button", { name: "Show password", exact: true }).click();
  assert.equal(await page.locator("#vaultSecret").getAttribute("type"), "text");
  await page.click("#vaultSubmit"); await textIncludes(page,"#vaultStatus","original password or PIN");
  assert.equal(await page.locator("#vaultSecret").getAttribute("type"), "password");
  await page.click("#vaultRestoreCancel");
  assert.equal(await page.locator("#vaultList button").count(),1);
  for (let attempt=0; attempt<2; attempt++) {
    await pick(page,"#vaultRestore"); await page.fill("#vaultSecret",secret); await page.click("#vaultSubmit");
    await textIncludes(page,"#vaultStatus",attempt ? "already here" : "Restored 1");
    assert.equal(await page.locator("#vaultList button").count(),2);
  }
  await page.locator("#vaultList button").first().click(); assert.equal(await page.inputValue("#vaultContent"),latest);
  await page.locator("#vaultList button").last().click(); assert.equal(await page.inputValue("#vaultContent"),first);

  const other = await startTestServer(); t.after(() => other.stop());
  const fresh = await context.newPage(); await fresh.goto(await other.browserUrl()); await fresh.click("#privatePromptsBtn");
  const tampered = structuredClone(exported);
  tampered.vault.contents.ciphertext = (tampered.vault.contents.ciphertext.startsWith("A") ? "B" : "A") + tampered.vault.contents.ciphertext.slice(1);
  await pick(fresh,"#vaultRestoreEmpty",{...file,buffer:Buffer.from(JSON.stringify(tampered))});
  await fresh.fill("#vaultSecret",secret); await fresh.click("#vaultSubmit"); await textIncludes(fresh,"#vaultStatus","verify");
  assert.equal((await (await fetch(other.base+"/api/vault")).json()).vault,null);
  await fresh.click("#vaultRestoreCancel"); await pick(fresh,"#vaultRestoreEmpty");
  await fresh.fill("#vaultSecret",secret); await fresh.click("#vaultSubmit");
  await fresh.click("#vaultList button"); assert.equal(await fresh.inputValue("#vaultContent"),first);
  await fresh.click("#vaultLock"); await fresh.click("#privatePromptsBtn"); await fresh.fill("#vaultSecret",secret);
  await fresh.click("#vaultSubmit"); await fresh.click("#vaultList button"); assert.equal(await fresh.inputValue("#vaultContent"),first);
  assert.equal(await fresh.locator("#vaultColorBtn").getAttribute("value"), "orange");
  assert.ok(!(await server.state()).store.prompts.some(p => p.title==="Private review"));
});

test("a conflicting private draft recovers as a separate prompt after another window saves", async t => {
  const { page, context, server } = await setup(t);
  const password = "two window test password";
  await page.click("#privatePromptsBtn"); await page.fill("#vaultSecret", password); await page.fill("#vaultConfirm", password);
  await page.click("#vaultSubmit"); await page.click("#vaultNew"); await page.fill("#vaultTitle", "Shared entry");
  await page.fill("#vaultContent", "Original"); await page.getByRole("button", { name: "Save private prompt" }).click();
  await page.click("#vaultList button");
  const other = await context.newPage(); await other.goto(server.base);
  const unlockOther = async () => {
    await other.click("#privatePromptsBtn"); await other.fill("#vaultSecret", password); await other.click("#vaultSubmit");
  };
  await unlockOther(); await other.click("#vaultList button");
  await page.fill("#vaultContent", "First window’s version"); await page.getByRole("button", { name: "Save private prompt" }).click();
  await textIncludes(page, "#vaultStatus", "Private prompt saved");
  await other.clock.install();
  await other.fill("#vaultContent", "Second window’s version");
  await other.getByRole("button", { name: "Save private prompt" }).click();
  await textIncludes(other, "#vaultStatus", "another window");
  await other.clock.fastForward(1000);
  assert.match(await other.locator("#vaultStatus").innerText(), /another window/);
  await other.click("#vaultLock"); await unlockOther();
  await textIncludes(other, "#vaultStatus", "separate copy");
  assert.equal(await other.inputValue("#vaultContent"), "Second window’s version");
  await other.getByRole("button", { name: "Save private prompt" }).click();
  await textIncludes(other, "#vaultStatus", "Private prompt saved");
  assert.equal(await other.locator("#vaultList button").count(), 2);
  await other.locator("#vaultList button").first().click(); assert.equal(await other.inputValue("#vaultContent"), "First window’s version");
  await other.locator("#vaultList button").last().click(); assert.equal(await other.inputValue("#vaultContent"), "Second window’s version");
});

test("two separate desktop libraries can connect, invite a friend, and edit a shared bank", async t => {
  const { startSharingFixture } = await import("./sharing-fixture.mjs");
  const host=await startSharingFixture(); t.after(()=>host.stop());
  const alice=await setup(t,{sharingUrl:host.origin, audit:true}), bob=await setup(t,{sharingUrl:host.origin});
  const A=alice.page, B=bob.page;
  await saveAfter(A, () => pickColor(A, "#promptColorBtn", "red"));
  const panel=p=>p.locator("#sharedDialog");
  const click=(p,label)=>panel(p).getByRole("button",{name:label,exact:true}).click();
  const fill=(p,label,value)=>panel(p).getByLabel(label,{exact:true}).fill(value);
  async function pair(p,account) {
    await p.click("#sharedBanksBtn");
    assert.equal(await panel(p).getByRole("link",{name:"Get connection code"}).getAttribute("href"),host.origin+"/connect");
    await fill(p,"Connection code",await host.code(account));
    await click(p,"Connect this computer"); await panel(p).getByText("Connected as "+account).waitFor();
  }
  await A.addScriptTag({path:process.env.PROMPT_KEEPER_AXE_PATH || require.resolve("axe-core/axe.min.js")});
  const auditShared=async () => {
    const issues=await A.evaluate(async()=> (await axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21aa"]}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
    assert.deepEqual(issues,[]);
  };
  await pair(A,"Alex"); await pair(B,"Bailey");
  await auditShared();
  await A.setViewportSize({width:320,height:640});
  await click(A,"People"); await click(A,"Invite a person");
  const code=await panel(A).getByLabel("One-time invitation").inputValue();
  assert.equal(await panel(A).evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await click(B,"Use invitation code"); await fill(B,"Invitation code",code); await click(B,"Accept invitation");
  await panel(B).getByText("Alex",{exact:true}).waitFor();
  await click(A,"‹ Back"); await click(A,"Banks"); await click(A,"New bank");
  await fill(A,"Bank name","Studio"); await click(A,"Create bank");
  await panel(A).getByRole("heading",{name:"Studio"}).waitFor();
  await auditShared();
  await A.screenshot({path:path.join(evidence,"shared-bank-narrow.png")});
  await click(A,"Invite people"); await panel(A).getByLabel("Access",{exact:true}).selectOption("editor"); await click(A,"Invite"); await panel(A).getByText("Invitation sent.").waitFor();
  await click(B,"Banks"); await click(B,"Join"); await panel(B).getByRole("heading",{name:"Studio"}).waitFor();
  await click(A,"‹ Back"); await click(A,"Add prompt");
  await panel(A).getByLabel("Start from").selectOption("one");
  const publication = A.waitForRequest(r => r.url().endsWith("/api/shared") && r.postDataJSON()?.action === "savePrompt");
  await click(A,"Add to bank"); await panel(A).getByRole("heading",{name:"Company brief"}).waitFor();
  assert.ok(!("color" in (await publication).postDataJSON()));
  await click(B,"Refresh"); await panel(B).getByRole("button",{name:/Company brief/}).click();
  await fill(B,"company","Example"); await fill(B,"audience","clients");
  await click(B,"Refresh"); await panel(B).locator('[data-variable="company"]').waitFor();
  assert.equal(await panel(B).getByLabel("company",{exact:true}).inputValue(),"Example");
  await click(B,"Copy prompt"); await textIncludes(B, "#sharedMessage", "Copied."); assert.match(await B.evaluate(()=>navigator.clipboard.readText()),/Research Example for clients/);
  await click(B,"Edit"); await fill(B,"Text","Bailey’s retained draft");
  await click(A,"Edit"); await fill(A,"Text","Alex’s current edit"); await click(A,"Save changes");
  await click(B,"Save changes"); await panel(B).getByText(/Your draft is still here/).waitFor();
  assert.equal(await panel(B).getByLabel("Text",{exact:true}).inputValue(),"Bailey’s retained draft");
  await click(B,"Save as a separate prompt"); await click(B,"Save to my library");
  await B.waitForFunction(()=>document.querySelector("#renderedPrompt").textContent.includes("Bailey’s retained draft"));
  await A.click("#sharedClose");
  await A.locator('[data-prompt-id="one"] .card-select').click();
  await A.locator("#promptMenu summary").click(); await A.click("#shareToBankBtn");
  await panel(A).getByRole("button",{name:/Studio/}).click();
  assert.equal(await panel(A).getByLabel("Title",{exact:true}).inputValue(),"Company brief");
  await A.click("#sharedClose"); await A.reload(); await A.click("#sharedBanksBtn");
  await panel(A).getByRole("button",{name:/Studio/}).click(); await click(A,"Members");
  await panel(A).getByText("Bailey",{exact:true}).waitFor();
  await B.click("#sharedBanksBtn"); await panel(B).getByRole("button",{name:/Studio/}).click();
  await panel(B).getByRole("button",{name:/Company brief/}).first().click();
  await click(A,"Pause sharing"); await A.click("#confirmAcceptBtn");
  await panel(A).getByRole("button",{name:"Resume sharing"}).waitFor();
  await click(B,"Save to my library"); await panel(B).getByText(/owner has paused sharing/).waitFor();
  assert.equal(await panel(B).getByRole("button",{name:"Add prompt"}).count(),0);
  await click(A,"Resume sharing"); await panel(A).getByRole("button",{name:"Pause sharing"}).waitFor();
  await click(B,"Check again"); await panel(B).getByRole("button",{name:"Add prompt"}).waitFor();
  await click(A,"Make viewer"); await A.click("#confirmAcceptBtn");
  await panel(A).getByRole("button",{name:"Make editor"}).waitFor();
  await click(B,"Refresh"); await panel(B).getByText("View only").waitFor();
  assert.equal(await panel(B).getByRole("button",{name:"Add prompt"}).count(),0);
  await panel(B).getByRole("button",{name:/Company brief/}).first().click();
  await panel(B).getByRole("button",{name:"Save to my library"}).waitFor();
  assert.equal(await panel(B).getByRole("button",{name:"Edit",exact:true}).count(),0);
  await click(B,"‹ Back"); await panel(B).getByText("View only").waitFor();
  host.env.SHARING_ENABLED="0";
  await click(B,"Refresh"); await panel(B).getByText("The sharing service is turned off.").waitFor();
  await click(B,"Disconnect this computer"); await B.click("#confirmAcceptBtn");
  await panel(B).getByRole("button",{name:"Connect this computer"}).waitFor();
  for (const p of [A,B]) assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
});

test("shortcuts, pinned prompts and default inputs work across search, launcher and reload", async t => {
  const { page, server, errors } = await setup(t);
  await edit(page, "two");
  await page.fill("#contentInput", "Write to {{name=Sam}} in a {{tone=warm|formal}} tone. Thank [NAME].");
  await page.fill("#shortcutInput","letter");
  await page.check("#pinInput"); await saved(page);
  await page.reload(); await page.waitForSelector(".prompt-card");
  await page.click("#quickLaunchBtn");
  const first = page.locator("#launcherResults [role=option]").first();
  assert.equal(await first.getAttribute("data-launcher-id"),"two");
  await page.fill("#launcherSearch","/letter"); await page.press("#launcherSearch","Enter");
  await textIncludes(page,"#launcherPreview","Write to Sam in a warm tone. Thank Sam.");
  await page.selectOption('[data-launcher-var="tone"]',"formal");
  await textIncludes(page,"#launcherPreview","formal tone.");
  await page.click("#launcherLibraryBtn");
  assert.equal(await page.inputValue('[data-var="name"]'),"Sam");
  await page.selectOption('[data-var="tone"]',"formal");
  await textIncludes(page,"#renderedPrompt","formal tone.");
  await page.click("#clearVarsBtn"); await textIncludes(page,"#renderedPrompt","warm tone.");
  await page.fill("#searchInput","/letter");
  assert.equal(await page.locator(".prompt-card").count(),1);
  assert.equal((await server.state()).store.prompts[1].shortcut,"/letter");
  assert.deepEqual(errors, []);
});

test("agent visibility follows the real MCP permissions across windows, including commands and Trash", async t => {
  const prompts = [...fixtures,
    { ...fixtures[1], id:"cmd", kind:"command", collection:"Terminal commands", title:"Example terminal command", content:"echo demo" },
    { ...fixtures[1], id:"removed", title:"Deleted prompt", deletedAt:new Date().toISOString() },
  ];
  const { page, context, server, errors, external } = await setup(t, { prompts });
  const config = (await (await fetch(server.base + "/api/mcp-config")).json()).mcpServers["prompt-keeper"];
  const visibleIds = () => {
    const results = callMcp(config, prompts.map(p => ["tools/call", { name:"get_prompt", arguments:{ id:p.id } }]));
    return prompts.filter((p, i) => !results[i].result.isError).map(p => p.id);
  };
  await textIncludes(page, "#itemAgentLabel", "Visible to MCP agents");
  const other = await context.newPage();
  await other.goto(await server.browserUrl());
  await other.click('[data-view="commands"]');
  await textIncludes(other, "#itemAgentLabel", "Hidden from MCP agents");
  assert.deepEqual(visibleIds(), ["one", "two"]);
  await page.click("#newPromptBtn");
  await textIncludes(page, "#captureVisibility", "Visible to MCP agents after saving");
  await page.selectOption("#captureType","command");
  await textIncludes(page, "#captureVisibility", "Hidden from MCP agents");
  await page.click("#captureCancelBtn");

  await page.focus("#itemAgentAccess");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#agentMode:enabled");
  assert.equal(await page.evaluate(() => document.activeElement.id), "agentMode");
  await page.selectOption("#agentMode","selected");
  await page.check('#agentItems input[value="cmd"]');
  await page.click("#agentSave");
  await textIncludes(page, "#itemAgentLabel", "Hidden from MCP agents");
  await textIncludes(other, "#itemAgentLabel", "Visible to MCP agents");
  assert.deepEqual(visibleIds(), ["cmd"]);
  await page.click('[data-view="trash"]');
  await textIncludes(page, "#itemAgentLabel", "Hidden from MCP agents");
  await page.click("#privatePromptsBtn");
  await textIncludes(page, "#vaultVisibility", "hidden from MCP agents");
  await page.click("#vaultClose");

  await other.click("#itemAgentAccess");
  await other.selectOption("#agentMode", "off");
  await other.click("#agentSave");
  await textIncludes(other, "#itemAgentLabel", "MCP access off");
  await page.click('[data-prompt-id="removed"] .card-select');
  await textIncludes(page, "#itemAgentLabel", "Hidden from MCP agents");
  assert.deepEqual(visibleIds(), []);
  await other.route("**/api/agent-access", route => route.abort());
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  await textIncludes(other, "#itemAgentLabel", "Agent access unavailable");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});

test("capture flags similar text before saving and agent settings persist", async t => {
  const { page, server } = await setup(t);
  const existing = (await server.state()).store.prompts[0];
  await page.click("#newPromptBtn");
  await page.fill("#captureContent",existing.content);
  await textIncludes(page,"#similarText","Already saved");
  await page.fill("#captureContent", existing.content + " Please.");
  await textIncludes(page,"#similarText","Similar to");
  await page.click("#openSimilar");
  assert.equal((await server.state()).store.prompts.length,2);
  await page.click("#settingsBtn"); await page.click("#manageAgents");
  await page.selectOption("#agentMode","selected"); await page.check('#agentItems input[value="one"]');
  await page.click("#agentSave"); await page.waitForSelector("#agentDialog",{state:"hidden"});
  await page.click("#manageAgents"); await page.waitForSelector("#agentMode:enabled");
  assert.equal(await page.inputValue("#agentMode"),"selected");
  assert.equal(await page.isChecked('#agentItems input[value="one"]'),true);
  await page.selectOption("#agentMode","off"); await page.click("#agentSave");
  await textIncludes(page,"#agentSummary","MCP is off");
  await page.route("**/api/update", route => route.fulfill({ json:{ available:true,latest:"9.0.0" } }));
  await page.check("#autoUpdate");
  await page.waitForSelector("#settingsBtn.update-ready",{state:"attached"});
  await page.uncheck("#autoUpdate");
  assert.equal(await page.locator("#settingsBtn.update-ready").count(), 0);
});

test("folder backup settings create an encrypted archive, preview it and turn off", async t => {
  const { page, server } = await setup(t);
  const { readdir } = await import("node:fs/promises");
  await page.setViewportSize({width:390,height:844});
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn");
  await page.click("#portablePanel > summary"); await page.fill("#backupFolder",server.directory);
  await page.fill("#backupPassword","test backup phrase"); await page.fill("#backupConfirm","test backup phrase");
  await page.click("#portableForm button[type=submit]");
  await page.locator("#portableNow").waitFor({ timeout: 25000 });
  assert.equal(await page.inputValue("#backupPassword"),"");
  const file = (await readdir(server.directory)).find(f => f.endsWith(".pkbackup"));
  await page.click("#portableOff"); await textIncludes(page,"#portableStatus","off");
  await page.click("#portableRestore > summary");
  await page.setInputFiles("#portableFile",path.join(server.directory,file));
  await page.fill("#portableSecret","test backup phrase");
  await page.click("#portableReview button");
  await page.locator("#backupReviewView").waitFor({ timeout: 12000 });
  assert.equal(await page.isDisabled("#restoreBackupBtn"),true);
});

test("returning to the library refreshes idle text and checks stale copies without losing filled inputs", async t => {
  const { page, server } = await setup(t);
  const change = async content => {
    const state = await server.state();
    const prompt = state.store.prompts.find(p => p.id === "one");
    const result = await fetch(server.base + "/api/state", {
      method:"PUT", headers:mutationHeaders(state), body:JSON.stringify({changes:[{...prompt, content}]})
    });
    assert.equal(result.status, 200);
  };
  await page.fill('[data-var="company"]', "Example");
  await page.fill('[data-var="audience"]', "staff");
  await change("First revision for {{company}} and [AUDIENCE].");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await textIncludes(page, "#renderedPrompt", "First revision for Example and staff.");

  await page.evaluate(() => navigator.clipboard.writeText("Previous clipboard"));
  await change("New revision for {{company}} and [AUDIENCE].");
  await page.click("#copyPromptBtn");
  await textIncludes(page, "#toastMessage", "Review it");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Previous clipboard");
  assert.equal((await server.state()).store.prompts.find(p => p.id === "one").useCount, 0);
  await saveAfter(page, () => page.click("#copyPromptBtn"));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "New revision for Example and staff.");
  await page.screenshot({path:path.join(evidence, "current-copy.png")});

  await page.click("#quickLaunchBtn"); await page.click('[data-launcher-id="one"]');
  await page.fill('[data-launcher-var="company"]', "Company");
  await page.fill('[data-launcher-var="audience"]', "readers");
  await change("Final version for {{company}} and [AUDIENCE].");
  await page.click("#launcherCopyBtn");
  await textIncludes(page, "#launcherMissing", "Review it");
  assert.equal(await page.locator("#launcherPreview").innerText(), "Final version for Company and readers.");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "New revision for Example and staff.");
  await saveAfter(page, () => page.click("#launcherCopyBtn"));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Final version for Company and readers.");
});

test("simultaneous copies add both uses and a racing edit keeps its text", async t => {
  const { page, context, server } = await setup(t);
  const other = await context.newPage(); await other.goto(server.base);
  for (const p of [page, other]) await p.click('[data-prompt-id="two"] .card-select');
  for (const editing of [false, true]) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const hold = async route => {
      if (route.request().method() === "PUT") await gate;
      await route.continue();
    };
    await page.route("**/api/state", hold);
    try {
      await page.bringToFront();
      const pending = page.waitForRequest(r => r.method() === "PUT");
      await page.click("#copyPromptBtn"); await pending;
      await other.bringToFront();
      if (editing) {
        await edit(other);
        await saveAfter(other, () => other.fill("#contentInput", "An edit during copy."));
      } else await saveAfter(other, () => other.click("#copyPromptBtn"));
    } finally { release(); }
    await saved(page); await page.unroute("**/api/state", hold);
    const item = (await server.state()).store.prompts.find(p => p.id === "two");
    assert.equal(item.useCount, editing ? 3 : 2);
    if (editing) assert.equal(item.content, "An edit during copy.");
    assert.equal(await page.isVisible("#recoveryBanner"), false);
  }
});

test("two windows assigning a shortcut keep both prompts and offer a new name", async t => {
  const {page, context, server} = await setup(t);
  const other = await context.newPage(); await other.goto(server.base);
  await edit(page, "one"); await edit(other, "two");
  const assign = async (p, name) => saveAfter(p, async () => {
    await p.fill("#shortcutInput", name); await p.press("#shortcutInput", "Tab");
  });
  await assign(page, "brief");
  await other.bringToFront();
  await other.fill("#titleInput", "My second prompt");
  await assign(other, "/Brief");
  await textIncludes(other, "#toastMessage", "/brief is taken");
  const {store} = await server.state();
  assert.equal(store.prompts.length, 2);
  assert.equal(store.prompts.find(p=>p.id==="two").title, "My second prompt");
  assert.deepEqual(store.prompts.filter(p=>p.shortcut==="/brief").map(p=>p.id), ["one"]);
  await other.screenshot({path:path.join(evidence,"shortcut-conflict.png")});
  await other.click("#toastAction");
  assert.equal(await other.evaluate(()=>document.activeElement.id), "shortcutInput");
  await assign(other,"/explain");
  await other.click("#quickLaunchBtn"); await other.fill("#launcherSearch","/brief");
  assert.equal(await other.locator("#launcherResults [role=option]").count(),1);
  await other.screenshot({path:path.join(evidence,"shortcut.png")});
});

test("legacy shortcut duplicates require an explicit launcher choice", async t => {
  const {page} = await setup(t, {prompts:fixtures.map(p=>({...p,shortcut:"/brief"}))});
  await page.click("#quickLaunchBtn"); await page.fill("#launcherSearch","/brief");
  await textIncludes(page,"#launcherStatus","multiple items");
  await page.press("#launcherSearch","Enter");
  assert.equal(await page.isVisible("#launcherPromptView"),false);
  await page.press("#launcherSearch","ArrowDown"); await page.press("#launcherSearch","Enter");
  assert.equal(await page.isVisible("#launcherPromptView"),true);
});

test("JSON import allows files through 5 MB and rejects the next byte", async t => {
  const {page, server} = await setup(t);
  const contents = JSON.stringify([{title:"Boundary", content:"Text"}]);
  for (const size of [4_999_999, 5_000_000, 5_000_001]) {
    await page.setInputFiles("#importFile", {name:"size.json",mimeType:"application/json",buffer:Buffer.from(contents.padEnd(size))});
    if (size <= 5_000_000) await page.click("#confirmCancelBtn");
    else await textIncludes(page, "#toastMessage", "up to 5 MB");
  }
  assert.equal((await server.state()).store.prompts.length,2);
});

test("a large UTF-8 library exports a restorable one-time archive or explicit raw JSON", async t => {
  const versions = Array.from({length:30},(_,i)=>({
    id:"archive-"+i, title:"Older version", label:"Version "+i, content:i+"é".repeat(90_000),
    createdAt:"2025-01-02T00:00:00.000Z", updatedAt:"2025-01-01T00:00:00.000Z"
  }));
  const {page,context,server} = await setup(t,{prompts:[{...fixtures[0],versions,color:"teal"},fixtures[1]]});
  const original = await server.state();
  assert.deepEqual(original.store.prompts.map(p => p.color), ["teal", undefined]);
  const json = JSON.stringify(original.store,null,2);
  assert.ok(json.length < 5_000_000 && Buffer.byteLength(json) > 5_000_000);
  await page.click("#settingsBtn"); await page.click("#exportBtn");
  await textIncludes(page,"#largeExportSize","5 MB");
  await page.screenshot({path:path.join(evidence,"large-export.png")});
  await page.setViewportSize({width:320,height:720});
  assert.ok(await page.locator("#largeExportDialog").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  await page.screenshot({path:path.join(evidence,"large-export-mobile.png")});
  const password = "test archive passphrase";
  await page.fill("#exportPassword",password); await page.fill("#exportConfirm","different");
  await page.click("#exportEncrypted"); await textIncludes(page,"#largeExportStatus","don’t match");
  await page.check("#exportShowPassword");
  assert.equal(await page.getAttribute("#exportConfirm","type"),"text");
  await page.keyboard.press("Escape");
  await page.locator("#largeExportDialog").waitFor({state:"hidden"});
  await page.click("#exportBtn"); await page.locator("#largeExportDialog").waitFor();
  assert.equal(await page.inputValue("#exportPassword"),"");
  assert.equal(await page.getAttribute("#exportPassword","type"),"password");
  await page.fill("#exportPassword",password); await page.fill("#exportConfirm",password);
  const download = page.waitForEvent("download",{timeout:30000});
  await page.click("#exportEncrypted");
  const file = await download;
  assert.match(file.suggestedFilename(),/\.pkbackup$/);
  assert.equal((await (await fetch(server.base+"/api/portable")).json()).enabled,false);
  assert.equal((await server.state()).revision,original.revision);

  const receiver = await startTestServer({freshLibrary:true});
  t.after(()=>receiver.stop());
  const to = await context.newPage();
  await to.goto(await receiver.browserUrl()); await to.waitForSelector(".prompt-card");
  await to.click("#settingsBtn"); await to.click("#openBackupsBtn");
  await to.click("#portablePanel > summary");
  // The initial destination check resets both forms, including any file set while disabled.
  await to.locator("#portableForm").waitFor();
  await to.click("#portableRestore > summary");
  await to.setInputFiles("#portableFile",{name:file.suggestedFilename(),mimeType:"application/octet-stream",buffer:await readFile(await file.path())});
  await to.fill("#portableSecret",password); await to.click("#portableReview button");
  await to.locator("#restoreBackupBtn").waitFor({timeout:25000}); await to.click("#restoreBackupBtn");
  await to.locator("#backupsDialog").waitFor({state:"hidden",timeout:25000});
  const restored = (await receiver.state()).store.prompts.filter(p=>!p.deletedAt);
  assert.deepEqual(restored, original.store.prompts);
  await to.close();
  await page.click("#settingsBtn"); await page.click("#exportBtn");
  const raw = page.waitForEvent("download"); await page.click("#exportRaw");
  assert.equal(await readFile(await (await raw).path(),"utf8"),json);
});

test("backup review explains shortcut conflicts before restoring the prompts", async t => {
  const shortcut = "/a-very-long-shortcut-for-review";
  const {page,server} = await setup(t, {prompts:[{...fixtures[0],shortcut:"/original"},{...fixtures[1],shortcut}]});
  const storage = new LibraryStorage(server.data,{});
  const backup = storage.createBackup("manual", {version:2,prompts:[{...fixtures[0],title:"New name",shortcut}]});
  await page.click("#settingsBtn"); await page.click("#openBackupsBtn");
  await page.locator('[data-review-backup="'+backup.id+'"]').click();
  await textIncludes(page, "#backupReviewPrompts", "Skip " + shortcut);
  await textIncludes(page, "#backupReviewPrompts", "Keep /original");
  await textIncludes(page, "#backupRestoreSafety", "Duplicate shortcuts");
  await page.setViewportSize({width:320,height:740});
  assert.ok(await page.locator("#backupReviewPrompts").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  await page.screenshot({path:path.join(evidence, "restore-conflict-mobile.png")});
  await page.click("#restoreBackupBtn"); await page.locator("#backupsDialog").waitFor({state:"hidden"});
  const {store} = await server.state();
  assert.equal(store.prompts.find(p=>p.id==="one").title,"New name");
  assert.equal(store.prompts.find(p=>p.id==="one").shortcut,"/original");
  assert.ok(store.prompts.find(p=>p.id==="two").deletedAt);
  assert.equal(store.prompts.find(p=>p.id==="two").shortcut,shortcut);
});

test("backup review restores missing history alone and offers the same safe choice for mixed changes", async t => {
  const {page,server} = await setup(t);
  const state = await server.state();
  const [one,two] = state.store.prompts;
  const versions = Array.from({length:30},(_,i)=>({
    id:"prior-"+i,label:"Old title "+i,title:"Earlier",content:"Historical content "+i,
    createdAt:"2025-01-02T00:00:00.000Z",updatedAt:"2025-01-01T00:00:00.000Z"
  }));
  const storage = new LibraryStorage(server.data,{});
  const backup = storage.createBackup("manual",{version:2,prompts:[{...one,useCount:88,versions},two]});
  const review = async id => {
    await page.click("#settingsBtn"); await page.click("#openBackupsBtn");
    await page.locator('[data-review-backup="'+id+'"]').click();
    await page.locator("#backupReviewView").waitFor();
  };
  await review(backup.id);
  await textIncludes(page,"#backupReviewSummary","30 revisions to recover");
  assert.equal(await page.isEnabled("#restoreBackupBtn"),true);
  assert.equal(await page.isVisible("#restoreHistoryBtn"),false);
  await page.screenshot({path:path.join(evidence,"recover-history.png")});
  await page.click("#restoreBackupBtn"); await page.locator("#backupsDialog").waitFor({state:"hidden"});
  await textIncludes(page,"#versionCount","30");
  const restored = await server.state();
  assert.deepEqual({...restored.store.prompts[0],versions:[]},one);
  assert.equal(new Set(restored.store.prompts[0].versions.map(v=>v.id)).size,30);
  await review(backup.id);
  assert.equal(await page.isDisabled("#restoreBackupBtn"),true);
  await page.click("#backupsCloseBtn");

  const mixed = storage.createBackup("manual",{version:2,prompts:[{...one,content:"Old text",versions:[{...versions[0],id:"extra"}]}]});
  await page.setViewportSize({width:320,height:740});
  await review(mixed.id);
  assert.ok(await page.locator("#backupReviewView").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.screenshot({path:path.join(evidence,"recover-mixed-mobile.png")});
  await page.click("#restoreHistoryBtn"); await page.locator("#backupsDialog").waitFor({state:"hidden"});
  const after = await server.state();
  assert.equal(after.store.prompts[0].versions.length,31);
  assert.equal(after.store.prompts[0].content,one.content);
  assert.deepEqual(after.store.prompts[1],two);
});
