if (new URLSearchParams(location.search).has("insert")) {
  let insertRequested = false;
  let prepared = null;
  function allowInsert(event) {
    if (!event.isTrusted) return;
    prepared = null;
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
  // Only the trusted gesture may authorize a specific preview. The local app
  // then rechecks its saved version before committing that same request once.
  document.addEventListener("promptKeeperPrepareInsert", event => {
    if (!insertRequested || !navigator.userActivation.isActive || typeof event.detail !== "string") return;
    insertRequested = false;
    const { text } = JSON.parse(event.detail);
    if (text !== document.querySelector("#launcherPreview")?.textContent) return;
    const request = event.detail;
    prepared = request;
    event.preventDefault();
    setTimeout(() => { if (prepared === request) prepared = null; }, 3000);
  });
  document.addEventListener("promptKeeperCancelInsert", event => {
    if (event.detail === prepared) prepared = null;
  });
  document.addEventListener("promptKeeperInsert", async event => {
    // Older app versions send their request in the click handler itself.
    if (!(insertRequested || (prepared && event.detail === prepared)) || !navigator.userActivation.isActive) return;
    prepared = null;
    insertRequested = false;
    const { id, text } = JSON.parse(event.detail);
    if (text !== document.querySelector("#launcherPreview")?.textContent) return;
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
