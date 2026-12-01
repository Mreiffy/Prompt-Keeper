const portInput = document.getElementById("port");
chrome.storage.local.get({ port: 5179 }).then(({ port }) => { portInput.value = port; });
if (location.hash === "#offline") document.getElementById("message").textContent = "Start Prompt Keeper on this computer, then return to your chat and open the extension again. If you use a different port, enter it below.";
document.getElementById("connection").addEventListener("submit", async event => {
  event.preventDefault();
  await chrome.storage.local.set({ port: Number(portInput.value) });
  document.getElementById("status").textContent = "Connection saved.";
});
