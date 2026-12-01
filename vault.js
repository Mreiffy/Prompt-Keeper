import {
  createVault, deviceAvailable, deviceBinding, disableDevice, enableDevice,
  openEntries, sealEntries, unlockWithDevice, unlockWithSecret,
} from "./vault-crypto.js";

const idleLimit = 5 * 60_000;
const byId = id => document.getElementById(id);

export function setupVault({ copyText, confirmAction }) {
  const dialog = byId("vaultDialog"), controls = byId("vaultControls");
  const auth = byId("vaultAuth"), editor = byId("vaultEditor"), list = byId("vaultList");
  const secret = byId("vaultSecret"), confirmation = byId("vaultConfirm");
  const title = byId("vaultTitle"), content = byId("vaultContent");
  let current = null, timer;

  function status(message, error = false) {
    const output = byId("vaultStatus");
    output.textContent = message;
    output.toggleAttribute("data-error", error);
  }
  function forget() {
    clearTimeout(timer);
    if (current) {
      current.controller.abort();
      current.key = null;
      current.entries = [];
      current = null;
    }
    auth.reset();
    editor.reset();
    secret.value = confirmation.value = title.value = content.value = "";
    list.replaceChildren();
    editor.hidden = auth.hidden = byId("vaultWorkspace").hidden = true;
    status("");
  }
  function lock() {
    forget();
    if (dialog.open) dialog.close();
  }
  function activity() {
    if (!current?.key) return;
    if (Date.now() >= current.deadline) { lock(); return; }
    current.deadline = Date.now() + idleLimit;
    clearTimeout(timer);
    timer = setTimeout(lock, idleLimit);
  }
  function dirty() {
    if (!current?.key || editor.hidden) return false;
    const original = current.entries.find(item => item.id === current.editId);
    return title.value !== (original?.title || "") || content.value !== (original?.content || "");
  }
  async function mayDiscard() {
    return !dirty() || await confirmAction("Discard unsaved private edits?", "Save the prompt first to keep these edits.", "Discard edits");
  }
  async function closeVault() {
    const view = current;
    // Closing a pending unlock must always invalidate its result.
    if (await mayDiscard() && current === view) lock();
  }
  function run(action) {
    const view = current;
    if (!view || view.busy) return;
    view.busy = true;
    controls.disabled = true;
    status("");
    Promise.resolve().then(() => action(view)).catch(error => {
      if (current !== view) return;
      const cancelled = error.name === "NotAllowedError" || error.name === "AbortError";
      status(cancelled ? "Device unlock was cancelled or unavailable. You can use your password or PIN." : error.message || String(error), true);
      if (!auth.hidden) {
        controls.disabled = false;
        (confirmation.required && secret.value && secret.value !== confirmation.value ? confirmation : secret).focus();
      }
    }).finally(() => {
      if (current === view) { view.busy = false; controls.disabled = false; }
    });
  }

  function authFields(view) {
    const creating = !view.vault;
    const method = creating ? byId("vaultMethod").value : view.vault.method;
    const pin = method === "pin", name = pin ? "PIN" : "Password";
    byId("vaultSecretLabel").textContent = name;
    byId("vaultConfirmLabel").textContent = pin ? "Confirm PIN" : "Confirm password";
    byId("vaultHint").textContent = creating ? (pin ? "Use 8–16 digits." : "Use at least 12 characters.") : "";
    byId("vaultIntro").textContent = creating
      ? "Create an encrypted vault on this device. Keep your password or PIN for recovery."
      : "Unlock your encrypted vault.";
    byId("vaultSubmit").textContent = creating ? "Create private vault" : "Unlock";
    byId("vaultMethodRow").hidden = byId("vaultConfirmRow").hidden = !creating;
    confirmation.required = creating;
    secret.autocomplete = creating ? "new-password" : "current-password";
    secret.inputMode = confirmation.inputMode = pin ? "numeric" : "text";
    byId("vaultDeviceUnlock").hidden = !(view.vault && deviceBinding(view.vault.id));
  }
  async function open() {
    if (dialog.open) return;
    forget();
    current = { controller: new AbortController(), entries: [], editId: null };
    dialog.showModal();
    run(async view => {
      status("Opening private prompts…");
      const response = await fetch("/api/vault", { signal: view.controller.signal });
      if (!response.ok) throw new Error("Could not read private prompts. Close and reopen to try again.");
      const record = await response.json();
      if (current !== view) return;
      Object.assign(view, { vault: record.vault, revision: record.revision, token: record.sessionToken });
      authFields(view);
      controls.disabled = auth.hidden = false;
      status("");
      secret.focus();
    });
  }
  async function persist(view, vault) {
    const response = await fetch("/api/vault", {
      method: "PUT", signal: view.controller.signal,
      headers: { "Content-Type": "application/json", "If-Match": view.revision, "X-Prompt-Keeper-Token": view.token },
      body: JSON.stringify(vault),
    });
    const record = await response.json();
    if (!response.ok) throw new Error(record.error || "Could not save private prompts.");
    if (current !== view) return;
    view.vault = vault;
    view.revision = record.revision;
  }
  function showList(view) {
    byId("vaultEmpty").hidden = view.entries.length > 0;
    list.replaceChildren(...view.entries.map(item => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.id = item.id;
      button.textContent = item.title;
      button.setAttribute("aria-pressed", String(item.id === view.editId));
      return button;
    }));
  }
  function showEditor(view, entry) {
    view.editId = entry?.id || null;
    title.value = entry?.title || "";
    content.value = entry?.content || "";
    byId("vaultDelete").hidden = !entry;
    editor.hidden = false;
    showList(view);
    title.focus();
  }
  function deviceOptions(view) {
    const setup = byId("vaultDeviceSetup"), local = byId("vaultLocalhost");
    setup.hidden = local.hidden = true;
    if (deviceBinding(view.vault.id)) {
      setup.textContent = "Disable device unlock";
      setup.hidden = false;
      return;
    }
    if (!window.webkit?.messageHandlers?.privateVaultDevice && location.hostname === "127.0.0.1" && window.PublicKeyCredential) {
      const url = new URL("/", location.href); url.hostname = "localhost";
      local.href = url.href; local.hidden = false;
      return;
    }
    deviceAvailable().then(available => {
      if (current !== view || !available) return;
      setup.textContent = "Enable device unlock"; setup.hidden = false;
    }).catch(() => {});
  }
  function enter(view, key, entries) {
    if (current !== view) return;
    view.key = key; view.entries = entries; view.deadline = Date.now() + idleLimit;
    secret.value = confirmation.value = "";
    auth.hidden = true;
    byId("vaultWorkspace").hidden = false;
    controls.disabled = false;
    showList(view);
    deviceOptions(view);
    activity();
    byId("vaultNew").focus();
  }
  async function saveEntries(view, entries) {
    const contents = await sealEntries(view.vault.id, view.key, entries);
    await persist(view, { ...view.vault, contents });
    if (current !== view) return;
    view.entries = entries;
    view.editId = null;
    editor.reset();
    editor.hidden = true;
    showList(view);
  }

  byId("privatePromptsBtn").addEventListener("click", open);
  byId("vaultClose").addEventListener("click", closeVault);
  byId("vaultLock").addEventListener("click", closeVault);
  dialog.addEventListener("cancel", event => { event.preventDefault(); void closeVault(); });
  dialog.addEventListener("close", () => { if (!dialog.open) forget(); });
  window.addEventListener("pagehide", lock);
  window.addEventListener("promptKeeperLockPrivate", lock);
  for (const event of ["pointerdown", "keydown", "input"]) dialog.addEventListener(event, activity, true);
  function checkDeadline() { if (current?.key && Date.now() >= current.deadline) lock(); }
  window.addEventListener("focus", checkDeadline);
  document.addEventListener("visibilitychange", checkDeadline);
  byId("vaultMethod").addEventListener("change", () => {
    secret.value = confirmation.value = "";
    authFields(current);
  });
  auth.addEventListener("submit", event => {
    event.preventDefault();
    run(async view => {
      const value = secret.value;
      if (!view.vault) {
        const method = byId("vaultMethod").value;
        if (method === "pin" && !/^\d{8,16}$/.test(value)) throw new Error("Use a PIN of 8–16 digits.");
        if (method === "password" && value.length < 12) throw new Error("Use a password with at least 12 characters.");
        if (value !== confirmation.value) throw new Error("The two entries must match.");
        const { key, vault } = await createVault(method, value);
        await persist(view, vault);
        enter(view, key, []);
      } else {
        secret.value = "";
        let key;
        try { key = await unlockWithSecret(view.vault, value); }
        catch { throw new Error("Could not unlock with that " + (view.vault.method === "pin" ? "PIN." : "password.")); }
        enter(view, key, await openEntries(view.vault, key));
      }
    });
  });
  byId("vaultDeviceUnlock").addEventListener("click", () => run(async view => {
    const key = await unlockWithDevice(view.vault.id, deviceBinding(view.vault.id), view.controller.signal);
    enter(view, key, await openEntries(view.vault, key));
  }));
  byId("vaultDeviceSetup").addEventListener("click", () => run(async view => {
    const id = view.vault.id, enrolled = deviceBinding(id);
    if (enrolled) await disableDevice(id);
    else await enableDevice(id, view.key, view.controller.signal);
    if (current !== view) return;
    deviceOptions(view);
    status(enrolled ? "Device unlock disabled." : "Device unlock enabled.");
  }));
  byId("vaultNew").addEventListener("click", async () => {
    const view = current;
    if (await mayDiscard() && current === view) showEditor(view, null);
  });
  list.addEventListener("click", async event => {
    const view = current, id = event.target.closest("button")?.dataset.id;
    if (id && id !== view.editId && await mayDiscard() && current === view) showEditor(view, view.entries.find(item => item.id === id));
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    run(async view => {
      const entry = { id: view.editId || crypto.randomUUID(), title: title.value.trim(), content: content.value };
      if (!entry.title || !entry.content.trim()) throw new Error("Enter a name and prompt.");
      const entries = view.editId ? view.entries.map(item => item.id === view.editId ? entry : item) : [...view.entries, entry];
      await saveEntries(view, entries);
      if (current === view) status("Private prompt saved.");
    });
  });
  byId("vaultCopy").addEventListener("click", () => run(async view => {
    const copied = await copyText(content.value, "Private prompt");
    if (current === view) status(copied ? "Private prompt copied." : "Clipboard unavailable.", !copied);
  }));
  byId("vaultDelete").addEventListener("click", () => run(async view => {
    if (!await confirmAction("Delete this private prompt?", "This removes it from the encrypted vault.", "Delete prompt") || current !== view) return;
    await saveEntries(view, view.entries.filter(item => item.id !== view.editId));
    if (current === view) status("Private prompt deleted.");
  }));
}
