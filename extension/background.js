const pendingPickers = new Map();

async function appAvailable(base) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(base + "/api/health", { signal: AbortSignal.timeout(5000), redirect: "error", credentials: "omit", cache: "no-store" });
      return response.ok && (await response.json()).mode === "private-desktop";
    } catch { /* A waking browser or computer may need a second loopback request. */ }
  }
  return false;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "save-selection", title: "Save to Prompt Keeper", contexts: ["selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "save-selection" && info.selectionText?.trim()) {
    captureSelection(info, tab).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL("options.html#offline") }));
  }
});

async function captureSelection(info, tab) {
  let text = info.selectionText;
  // Chrome can collapse line breaks in selectionText. Preserve formatting when
  // the same selection is still present in the originating frame.
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [info.frameId ?? 0] },
      func: () => window.getSelection()?.toString()
    });
    const plain = s => s.replace(/\s+/gu, " ").trim();
    if (frame.result && plain(frame.result) === plain(text)) text = frame.result;
  } catch { /* The browser-provided selection is sufficient. */ }
  await openPicker(tab, text);
}
async function openPicker(tab, selection = "") {
  if (!tab?.id || (!selection && !/^https?:\/\//.test(tab.url || ""))) {
    await chrome.tabs.create({ url: chrome.runtime.getURL("options.html#chat") });
    return;
  }
  const { port = 5179 } = await chrome.storage.local.get("port");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    await chrome.tabs.create({ url: chrome.runtime.getURL("options.html#offline") });
    return;
  }
  const base = "http://127.0.0.1:" + port;
  if (!await appAvailable(base)) {
    await chrome.tabs.create({ url: chrome.runtime.getURL("options.html#offline") });
    return;
  }
  const url = base + (selection ? "/?capture=" : "/?launcher=1&insert=") + crypto.randomUUID();
  // Selection text never goes in the URL or durable extension storage.
  const pair = selection
    ? { url, selection: selection.length > 200000 ? "" : selection, expires: Date.now() + 300000 }
    : { target: tab.id, origin: new URL(tab.url).origin, url };
  const pairing = chrome.windows.create({ url, type: "popup", width: 640, height: 560, focused: true }).then(picker =>
    chrome.storage.session.set({ ["picker-" + picker.tabs[0].id]: pair })
  );
  pendingPickers.set(url, pairing);
  try { await pairing; }
  finally { pendingPickers.delete(url); }
}
chrome.action.onClicked.addListener(tab => { openPicker(tab).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL("options.html#offline") })); });
chrome.tabs.onRemoved.addListener(id => { chrome.storage.session.remove("picker-" + id); });

// This function runs only after selection, in the tab that invoked the extension.
function insertIntoComposer(text, expectedOrigin) {
  if (location.origin !== expectedOrigin) return false;
  const selector = 'textarea:not([readonly]):not([disabled]), [contenteditable="true"], [contenteditable="plaintext-only"]';
  const usable = el => el && el.getClientRects().length && getComputedStyle(el).visibility === "visible" && !el.closest('[aria-hidden="true"],[inert]');
  const focused = document.activeElement?.closest(selector);
  const fields = [...document.querySelectorAll(selector)].filter(usable);
  const field = usable(focused) ? focused : fields.find(el => el.id === "prompt-textarea") || (fields.length === 1 ? fields[0] : null);
  if (!field) return false;
  field.focus();
  if (field instanceof HTMLTextAreaElement) {
    field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return true;
  }
  const selection = getSelection();
  if (!selection?.rangeCount || !field.contains(selection.anchorNode)) {
    const range = document.createRange(); range.selectNodeContents(field); range.collapse(false);
    selection.removeAllRanges(); selection.addRange(range);
  }
  return document.execCommand("insertText", false, text);
}

async function handle(message, sender) {
  if (sender.frameId !== 0 || !sender.tab) return false;
  // A fast-loading picker can ask for its pairing before windows.create resolves.
  if (pendingPickers.has(sender.url)) await pendingPickers.get(sender.url);
  const key = "picker-" + sender.tab.id;
  const pair = (await chrome.storage.session.get(key))[key];
  if (!pair || sender.url !== pair.url) return false;
  if (pair.expires) {
    if (message.type === "close") { await chrome.tabs.remove(sender.tab.id); return true; }
    if (message.type !== "capture" || pair.expires < Date.now()) return false;
    await chrome.storage.session.set({ [key]: { url: pair.url, expires: pair.expires } });
    return { selection: pair.selection };
  }
  if (message.type === "ready") return true;
  if (message.type === "close") { await chrome.tabs.remove(sender.tab.id); return true; }
  if (message.type !== "insert" || typeof message.text !== "string" || message.text.length > 1000000) return false;
  const [result] = await chrome.scripting.executeScript({ target: { tabId: pair.target }, func: insertIntoComposer, args: [message.text, pair.origin] });
  return result?.result === true;
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, () => reply(false));
  return true;
});
