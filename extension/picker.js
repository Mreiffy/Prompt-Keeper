if (new URLSearchParams(location.search).has("insert")) {
  let insertRequested = false;
  function allowInsert(event) {
    if (!event.isTrusted) return;
    insertRequested = true;
    setTimeout(() => { insertRequested = false; }, 0);
  }
  window.addEventListener("click", event => {
    if (event.target.closest?.("#launcherInsertBtn")) allowInsert(event);
  }, true);
  window.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && event.target.closest?.("#launcherDialog[open]")) allowInsert(event);
  }, true);
  document.addEventListener("promptKeeperCheckInsert", async () => {
    if (await chrome.runtime.sendMessage({ type: "ready" })) document.dispatchEvent(new Event("promptKeeperInsertReady"));
  });
  document.addEventListener("promptKeeperInsert", async event => {
    if (!insertRequested || !navigator.userActivation.isActive) return;
    insertRequested = false;
    const { id, text } = JSON.parse(event.detail);
    let ok = false;
    try { ok = await chrome.runtime.sendMessage({ type: "insert", text }); }
    finally { document.dispatchEvent(new CustomEvent("promptKeeperInsertResult", { detail: JSON.stringify({ id, ok }) })); }
  });
  document.addEventListener("promptKeeperPickerClose", () => chrome.runtime.sendMessage({ type: "close" }).catch(() => {}));
}

if (new URLSearchParams(location.search).has("capture")) {
  document.addEventListener("promptKeeperRequestCapture", async () => {
    const data = await chrome.runtime.sendMessage({ type: "capture" }).catch(() => null);
    document.dispatchEvent(new CustomEvent("promptKeeperCapture", { detail: data?.selection }));
  }, { once: true });
  document.addEventListener("promptKeeperCaptureClose", () => chrome.runtime.sendMessage({ type: "close" }).catch(() => {}));
}
