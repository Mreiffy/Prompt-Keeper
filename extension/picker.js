if (new URLSearchParams(location.search).has("insert")) {
  document.addEventListener("promptKeeperCheckInsert", async () => {
    if (await chrome.runtime.sendMessage({ type: "ready" })) document.dispatchEvent(new Event("promptKeeperInsertReady"));
  });
  document.addEventListener("promptKeeperInsert", async event => {
    const { id, text } = JSON.parse(event.detail);
    let ok = false;
    try { ok = await chrome.runtime.sendMessage({ type: "insert", text }); }
    finally { document.dispatchEvent(new CustomEvent("promptKeeperInsertResult", { detail: JSON.stringify({ id, ok }) })); }
  });
  document.addEventListener("promptKeeperPickerClose", () => chrome.runtime.sendMessage({ type: "close" }).catch(() => {}));
}
