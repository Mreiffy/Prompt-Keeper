import {
  createVault, deviceAvailable, deviceBinding, disableDevice, enableDevice,
  openDraft, openEntries, sealDraft, sealEntries, unlockWithDevice, unlockWithSecret,
} from "./vault-crypto.js";
import { mergePrivateEntries, validPrivateEntries, validVault } from "./vault-format.js";

const idleLimit = 5 * 60_000;
const byId = id => document.getElementById(id);
const draftPrefix = id => "promptKeeper.privateDraft." + id + ".";
const backupFormat = "prompt-keeper-private-vault";

export function setupVault({ copyText, confirmAction, downloadJson }) {
  const dialog = byId("vaultDialog"), controls = byId("vaultControls");
  const auth = byId("vaultAuth"), editor = byId("vaultEditor"), list = byId("vaultList");
  const secret = byId("vaultSecret"), confirmation = byId("vaultConfirm");
  const title = byId("vaultTitle"), content = byId("vaultContent");
  let current = null, timer;
  let lastDraftWrite = Promise.resolve(true);

  function setSecretVisibility(input, visible) {
    input.type = visible ? "text" : "password";
    const button = input.nextElementSibling;
    const name = input.inputMode === "numeric" ? "PIN" : "password";
    const label = (visible ? "Hide " : "Show ") + name + (input === confirmation ? " confirmation" : "");
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  function clearSecrets() {
    for (const input of [secret, confirmation]) {
      input.value = "";
      setSecretVisibility(input, false);
    }
  }
  for (const input of [secret, confirmation]) {
    input.nextElementSibling.addEventListener("click", event => {
      const { selectionStart, selectionEnd, selectionDirection } = input;
      setSecretVisibility(input, input.type === "password");
      if (event.detail > 0) input.focus({ preventScroll: true });
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    });
  }
  function status(message, error = false) {
    const output = byId("vaultStatus");
    if (output.textContent !== message) output.textContent = message;
    output.toggleAttribute("data-error", error);
  }
  function forget() {
    clearTimeout(timer);
    if (current) {
      current.controller.abort();
      clearTimeout(current.draft?.feedback);
      current.key = null;
      current.entries = [];
      current.drafts = [];
      current.draft = current.backup = null;
      current = null;
    }
    auth.reset();
    editor.reset();
    clearSecrets();
    title.value = content.value = "";
    list.replaceChildren();
    byId("vaultBackupOptions").open = false;
    byId("vaultBackupFile").value = "";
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
  function clearDraft(draft) {
    if (!draft) return;
    clearTimeout(draft.feedback);
    draft.change++;
    if (draft.stored && localStorage.getItem(draft.slot) === draft.stored) localStorage.removeItem(draft.slot);
    draft.stored = null;
  }
  function rememberDraft() {
    const view = current;
    if (!view?.draft || editor.hidden) return;
    const draft = view.draft;
    clearTimeout(draft.feedback);
    const changed = dirty();
    byId("vaultDiscard").hidden = !changed;
    if (!changed) {
      clearDraft(draft);
      status("");
      return;
    }
    const pending = "Unsaved changes";
    status(pending);
    const change = ++draft.change;
    const values = { id: draft.id, base: draft.base, title: title.value, content: content.value };
    lastDraftWrite = sealDraft(view.vault.id, view.key, values).then(box => {
      if (change !== draft.change) return true;
      // A second window may have resumed the same draft. Keep both edits.
      if (localStorage.getItem(draft.slot) !== draft.stored) draft.slot = draftPrefix(view.vault.id) + crypto.randomUUID();
      const stored = JSON.stringify(box);
      localStorage.setItem(draft.slot, stored);
      draft.stored = stored;
      if (current === view && view.draft === draft) {
        draft.feedback = setTimeout(() => {
          if (current !== view || view.draft !== draft || change !== draft.change || byId("vaultStatus").textContent !== pending) return;
          status("Encrypted draft saved. Choose Save private prompt to finish.");
        }, 400);
      }
      return true;
    }).catch(() => {
      if (current === view && view.draft === draft && change === draft.change) status("Could not keep a recovery draft. Save this prompt before closing.", true);
      return false;
    });
  }
  async function mayDiscard() {
    if (!dirty()) return true;
    const view = current;
    if (!await confirmAction("Discard this draft?", "Your last saved prompt will be kept.", "Discard draft") || view !== current) return false;
    clearDraft(view.draft);
    return true;
  }
  async function closeVault() {
    const view = current;
    if (dirty() && !await lastDraftWrite && !await mayDiscard()) return;
    if (current === view) lock();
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
    const source = view.backup || view.vault;
    const creating = !source;
    const method = creating ? byId("vaultMethod").value : source.method;
    const pin = method === "pin", name = pin ? "PIN" : "Password";
    byId("vaultSecretLabel").textContent = name;
    byId("vaultConfirmLabel").textContent = pin ? "Confirm PIN" : "Confirm password";
    byId("vaultHint").textContent = creating && pin ? "Use 8–16 digits." : "";
    byId("vaultIntro").textContent = view.backup
      ? "Unlock this backup with its original password or PIN. Restoring keeps your existing prompts."
      : creating
      ? "Create an encrypted vault on this device. Keep your password or PIN for recovery."
      : "Unlock your encrypted vault.";
    byId("vaultSubmit").textContent = view.backup ? "Restore private prompts" : creating ? "Create private vault" : "Unlock";
    byId("vaultMethodRow").hidden = byId("vaultConfirmRow").hidden = !creating;
    confirmation.required = creating;
    secret.autocomplete = creating ? "new-password" : "current-password";
    secret.inputMode = confirmation.inputMode = pin ? "numeric" : "text";
    clearSecrets();
    byId("vaultDeviceUnlock").hidden = Boolean(view.backup) || !(view.vault && deviceBinding(view.vault.id));
    byId("vaultRestoreEmpty").hidden = !creating;
    byId("vaultRestoreCancel").hidden = !view.backup;
  }
  async function open() {
    if (dialog.open) return;
    forget();
    current = { controller: new AbortController(), entries: [], drafts: [], editId: null };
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
    byId("vaultEmpty").hidden = view.entries.length + view.drafts.length > 0;
    list.replaceChildren(...view.entries.map(item => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.id = item.id;
      button.textContent = item.title;
      button.setAttribute("aria-pressed", String(item.id === view.editId));
      return button;
    }), ...view.drafts.map(draft => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.draft = draft.slot;
      button.textContent = "Resume draft · " + (draft.title || "Untitled prompt");
      return button;
    }));
  }
  function showEditor(view, entry, recovered) {
    view.editId = entry?.id || null;
    view.draft = {
      id: entry?.id || recovered?.id || crypto.randomUUID(), base: view.revision, change: 0,
      slot: recovered?.slot || draftPrefix(view.vault.id) + crypto.randomUUID(), stored: recovered?.stored || null,
    };
    title.value = recovered?.title ?? entry?.title ?? "";
    content.value = recovered?.content ?? entry?.content ?? "";
    byId("vaultDelete").hidden = !entry;
    byId("vaultDiscard").hidden = !recovered;
    editor.hidden = false;
    status("");
    showList(view);
    title.focus();
  }
  function resumeDraft(view, draft) {
    view.drafts = view.drafts.filter(item => item !== draft);
    const entry = view.entries.find(item => item.id === draft.id);
    const keepCopy = entry && draft.base !== view.revision;
    showEditor(view, keepCopy ? null : entry, draft);
    if (keepCopy) view.draft.id = crypto.randomUUID();
    status(keepCopy ? "Recovered draft. The vault changed elsewhere. Save to keep a separate copy." : "Recovered your encrypted draft. Save or discard your changes.");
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
  async function enter(view, key, entries) {
    if (current !== view) return;
    view.key = key; view.entries = entries; view.deadline = Date.now() + idleLimit;
    clearSecrets();
    auth.hidden = true;
    byId("vaultWorkspace").hidden = false;
    showList(view);
    deviceOptions(view);
    activity();
    await lastDraftWrite;
    if (current !== view) return;
    try {
      const prefix = draftPrefix(view.vault.id);
      for (const slot of Object.keys(localStorage).filter(name => name.startsWith(prefix))) {
        const stored = localStorage.getItem(slot);
        if (!stored) continue;
        try {
          const draft = await openDraft(view.vault.id, key, JSON.parse(stored));
          if (current !== view) return;
          const original = entries.find(entry => entry.id === draft.id);
          if (original && original.title === draft.title && original.content === draft.content) {
            if (localStorage.getItem(slot) === stored) localStorage.removeItem(slot);
          } else view.drafts.push({ ...draft, slot, stored });
        } catch { if (current === view) status("A recovery draft could not be opened.", true); }
      }
    } catch { if (current === view) status("Draft recovery storage is unavailable.", true); }
    if (current !== view) return;
    controls.disabled = false;
    if (view.drafts.length === 1) resumeDraft(view, view.drafts[0]);
    else { showList(view); byId("vaultNew").focus(); }
  }
  async function writeEntries(view, entries) {
    const contents = await sealEntries(view.vault.id, view.key, entries);
    await persist(view, { ...view.vault, contents });
    if (current === view) view.entries = entries;
  }
  function finishEditing(view) {
    clearDraft(view.draft);
    view.draft = null;
    view.editId = null;
    editor.reset();
    editor.hidden = true;
    showList(view);
    byId("vaultNew").focus();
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
  byId("vaultMethod").addEventListener("change", () => authFields(current));
  const backupFile = byId("vaultBackupFile");
  for (const id of ["vaultRestore", "vaultRestoreEmpty"]) byId(id).addEventListener("click", () => backupFile.click());
  backupFile.addEventListener("change", () => {
    const file = backupFile.files[0];
    backupFile.value = "";
    if (!file) return;
    run(async view => {
      if (file.size > 8_010_000) throw new Error("This file is too large for a Prompt Keeper vault backup.");
      let backup;
      try { backup = JSON.parse(await file.text()); } catch {}
      if (backup?.format !== backupFormat || !validVault(backup.vault)) throw new Error("Choose an encrypted Prompt Keeper vault backup.");
      if (current !== view) return;
      view.backup = backup.vault;
      byId("vaultWorkspace").hidden = true;
      authFields(view);
      controls.disabled = auth.hidden = false;
      secret.focus();
    });
  });
  function leaveRestore(view) {
    view.backup = null;
    authFields(view);
    auth.hidden = Boolean(view.key);
    byId("vaultWorkspace").hidden = !view.key;
    status("");
    (view.key ? byId("vaultRestore") : secret).focus();
  }
  byId("vaultRestoreCancel").addEventListener("click", () => leaveRestore(current));
  byId("vaultBackup").addEventListener("click", () => run(async view => {
    const latest = await fetch("/api/vault", { signal: view.controller.signal });
    if (!latest.ok) throw new Error("Could not read the saved vault for backup.");
    const record = await latest.json();
    if (current !== view) return;
    if (!record.vault || record.vault.id !== view.vault.id) throw new Error("Reopen Private prompts before backing up.");
    const result = await downloadJson({ format: backupFormat, vault: record.vault }, "prompt-keeper-private");
    if (current !== view || result === "cancelled") return;
    status(result === "saved" ? "Encrypted vault backup exported." : "Could not export the backup.", result !== "saved");
  }));
  async function restoreBackup(view, value) {
    const backup = view.backup;
    let key;
    try { key = await unlockWithSecret(backup, value); }
    catch { throw new Error("Could not unlock the backup. Use its original password or PIN."); }
    let entries;
    try {
      entries = await openEntries(backup, key);
      if (!validPrivateEntries(entries)) throw new Error();
    } catch { throw new Error("Could not verify the encrypted prompts in this backup."); }
    if (current !== view) return;
    const before = view.entries.length;
    if (!view.vault) {
      await persist(view, backup);
      if (current !== view) return;
      view.backup = null;
      await enter(view, key, entries);
    } else {
      const merged = mergePrivateEntries(view.entries, entries);
      if (merged.length > before) await writeEntries(view, merged);
      if (current !== view) return;
      leaveRestore(view);
      showList(view);
    }
    if (current === view) {
      const added = view.entries.length - before;
      status(added ? `Restored ${added} private prompt${added === 1 ? "" : "s"}.` : "Backup restored. All saved prompts are already here.");
    }
  }
  auth.addEventListener("submit", event => {
    event.preventDefault();
    run(async view => {
      const value = secret.value;
      if (view.backup) {
        clearSecrets();
        await restoreBackup(view, value);
      } else if (!view.vault) {
        const method = byId("vaultMethod").value;
        if (method === "pin" && !/^\d{8,16}$/.test(value)) throw new Error("Use a PIN of 8–16 digits.");
        if (!value) throw new Error("Enter a password.");
        if (value !== confirmation.value) throw new Error("The two entries must match.");
        const { key, vault } = await createVault(method, value);
        await persist(view, vault);
        await enter(view, key, []);
      } else {
        clearSecrets();
        let key;
        try { key = await unlockWithSecret(view.vault, value); }
        catch { throw new Error("Could not unlock with that " + (view.vault.method === "pin" ? "PIN." : "password.")); }
        await enter(view, key, await openEntries(view.vault, key));
      }
    });
  });
  byId("vaultDeviceUnlock").addEventListener("click", () => run(async view => {
    const key = await unlockWithDevice(view.vault.id, deviceBinding(view.vault.id), view.controller.signal);
    await enter(view, key, await openEntries(view.vault, key));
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
    const view = current, button = event.target.closest("button");
    if (!button || button.dataset.id === view.editId || !await mayDiscard() || current !== view) return;
    if (button.dataset.draft) resumeDraft(view, view.drafts.find(item => item.slot === button.dataset.draft));
    else showEditor(view, view.entries.find(item => item.id === button.dataset.id));
  });
  editor.addEventListener("input", rememberDraft);
  byId("vaultDiscard").addEventListener("click", async () => {
    const view = current;
    if (await mayDiscard() && current === view) { finishEditing(view); status("Draft discarded."); }
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    run(async view => {
      const entry = { id: view.draft.id, title: title.value.trim(), content: content.value };
      if (!entry.title || !entry.content.trim()) throw new Error("Enter a name and prompt.");
      const entries = view.editId ? view.entries.map(item => item.id === view.editId ? entry : item) : [...view.entries, entry];
      await writeEntries(view, entries);
      if (current === view) { finishEditing(view); status("Private prompt saved."); }
    });
  });
  byId("vaultCopy").addEventListener("click", () => run(async view => {
    const copied = await copyText(content.value, "Private prompt");
    if (current === view) status(copied ? "Private prompt copied." : "Clipboard unavailable.", !copied);
  }));
  byId("vaultDelete").addEventListener("click", () => run(async view => {
    if (!await confirmAction("Delete this private prompt?", "This removes it from the encrypted vault.", "Delete prompt") || current !== view) return;
    await writeEntries(view, view.entries.filter(item => item.id !== view.editId));
    if (current === view) { finishEditing(view); status("Private prompt deleted."); }
  }));
}
