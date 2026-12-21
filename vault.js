import { appFetch as fetch } from "./browser-access.js";
import { cleanColor, colorBadge, colorField, colorName, promptColors, setButtonColor } from "./prompt-colors.js";
import {
  createVault, deviceAvailable, deviceBinding, disableDevice, enableDevice,
  openDraft, openEntries, sealDraft, sealEntries, unlockWithDevice, unlockWithSecret, wrapVaultKey,
} from "./vault-crypto.js";
import { mergePrivateEntries, validPrivateEntries, validVault } from "./vault-format.js";

const idleLimit = 5 * 60_000;
const byId = id => document.getElementById(id);
const draftPrefix = id => "promptKeeper.privateDraft." + id + ".";
const backupFormat = "prompt-keeper-private-vault";

export function setupVault({ copyText, confirmAction, downloadJson }) {
  const dialog = byId("vaultDialog"), controls = byId("vaultControls");
  const auth = byId("vaultAuth"), editor = byId("vaultEditor"), list = byId("vaultList");
  const colorButton = byId("vaultColorBtn"), colorFilter = byId("vaultColorFilter");
  const secret = byId("vaultSecret"), confirmation = byId("vaultConfirm");
  const oldSecret = byId("vaultCurrent"), credentialFields = [oldSecret, secret, confirmation];
  const deviceUnlock = byId("vaultDeviceUnlock"), deviceSetup = byId("vaultDeviceSetup");
  const touchId = Boolean(window.webkit?.messageHandlers?.privateVaultDevice);
  const title = byId("vaultTitle"), content = byId("vaultContent");
  let current = null, timer;
  let lastDraftWrite = Promise.resolve(true);

  function setSecretVisibility(input, visible) {
    input.type = visible ? "text" : "password";
    const button = input.nextElementSibling;
    const name = input.inputMode === "numeric" ? "PIN" : "password";
    const label = (visible ? "Hide " : "Show ") + (input === oldSecret ? "current " : "") + name + (input === confirmation ? " confirmation" : "");
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  function clearSecrets(keepCurrent = false) {
    for (const input of credentialFields) {
      if (input !== oldSecret || !keepCurrent) input.value = "";
      setSecretVisibility(input, false);
    }
  }
  for (const input of credentialFields) {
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
      current.draft = current.backup = current.capture = null;
      current = null;
    }
    auth.reset();
    editor.reset();
    clearSecrets();
    title.value = content.value = "";
    list.replaceChildren();
    colorFilter.replaceChildren();
    colorFilter.hidden = true;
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
    return title.value !== (original?.title || "") || content.value !== (original?.content || "") ||
      colorButton.value !== cleanColor(original?.color);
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
    const values = { id: draft.id, base: draft.base, title: title.value, content: content.value, ...colorField(colorButton.value) };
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
        if (view.changing && !oldSecret.value) oldSecret.focus();
        else (confirmation.required && secret.value && secret.value !== confirmation.value ? confirmation : secret).focus();
      }
    }).finally(() => {
      if (current === view) { view.busy = false; controls.disabled = false; }
    });
  }

  function authFields(view, keepCurrent = false) {
    const source = view.backup || view.vault;
    const creating = !source;
    const choosing = creating || view.changing;
    const method = choosing ? byId("vaultMethod").value : source.method;
    const pin = method === "pin", name = pin ? "PIN" : "Password";
    byId("vaultSecretLabel").textContent = view.changing ? (pin ? "New PIN" : "New password") : name;
    byId("vaultConfirmLabel").textContent = (view.changing ? "Confirm new " : "Confirm ") + (pin ? "PIN" : "password");
    byId("vaultHint").textContent = choosing && pin ? "Use 8–16 digits." : "";
    byId("vaultCurrentRow").hidden = !view.changing;
    oldSecret.required = Boolean(view.changing);
    oldSecret.inputMode = view.vault?.method === "pin" ? "numeric" : "text";
    byId("vaultCurrentLabel").textContent = view.vault?.method === "pin" ? "Current PIN" : "Current password";
    byId("vaultIntro").textContent = view.backup
      ? "Unlock this backup with its original password or PIN. Restoring keeps your existing prompts."
      : view.changing ? "Choose a new vault credential. Older backups open with the password or PIN used when they were made."
      : creating
      ? "Keep your password or PIN for recovery." + (view.canUseDevice ? (touchId ? " You can enable Touch ID next." : " You can enable a passkey next.") : "")
      : view.capture ? "Unlock to review your private prompt." : "Unlock your encrypted vault.";
    const enrolled = !view.backup && !choosing && view.canUseDevice && deviceBinding(view.vault.id);
    deviceUnlock.hidden = !enrolled;
    deviceUnlock.textContent = touchId ? "Unlock with Touch ID" : "Unlock with passkey";
    byId("vaultSubmit").textContent = view.backup ? "Restore private prompts" : view.changing ? "Save new credential" : creating ? "Create private vault" : enrolled ? (pin ? "Unlock with PIN" : "Unlock with password") : "Unlock";
    byId("vaultSubmit").classList.toggle("primary", !enrolled);
    byId("vaultMethodRow").hidden = byId("vaultConfirmRow").hidden = !choosing;
    confirmation.required = Boolean(choosing);
    secret.autocomplete = choosing ? "new-password" : "current-password";
    secret.inputMode = confirmation.inputMode = pin ? "numeric" : "text";
    clearSecrets(keepCurrent);
    byId("vaultRestoreEmpty").hidden = !creating;
    byId("vaultRestoreCancel").textContent = view.changing ? "Cancel" : "Cancel restore";
    byId("vaultRestoreCancel").hidden = !view.backup && !view.changing;
  }
  function open(capture = null, { closeOnFinish = false } = {}) {
    if (dialog.open) return;
    forget();
    current = { controller: new AbortController(), entries: [], drafts: [], editId: null, capture, closeOnFinish };
    byId("vaultWorkspace").toggleAttribute("data-capture", Boolean(capture));
    dialog.showModal();
    run(async view => {
      status("Opening private prompts…");
      const response = await fetch("/api/vault", { signal: view.controller.signal });
      if (!response.ok) throw new Error("Could not read private prompts. Close and reopen to try again.");
      const record = await response.json();
      view.canUseDevice = await deviceAvailable().catch(() => false);
      if (current !== view) return;
      Object.assign(view, { vault: record.vault, revision: record.revision, token: record.sessionToken });
      authFields(view);
      controls.disabled = auth.hidden = false;
      status("");
      (deviceUnlock.hidden ? secret : deviceUnlock).focus();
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
  colorFilter.addEventListener("change", () => {
    if (!current?.key) return;
    current.filterColor = colorFilter.value === "all" ? null : colorFilter.value;
    showList(current);
  });
  function showList(view) {
    // A capture window should only show the selection being reviewed.
    if (byId("vaultWorkspace").hasAttribute("data-capture")) return;
    const colors = new Set([...view.entries, ...view.drafts].map(item => cleanColor(item.color)));
    if (colors.size < 2 || !colors.has(view.filterColor)) view.filterColor = null;
    colorFilter.hidden = colors.size < 2;
    colorFilter.replaceChildren(new Option("All colors", "all"), ...[...promptColors, ""]
      .filter(color => colors.has(color)).map(color => new Option(colorName(color), color)));
    colorFilter.value = view.filterColor ?? "all";
    const visible = item => view.filterColor === null || view.filterColor === cleanColor(item.color);
    byId("vaultEmpty").hidden = view.entries.length + view.drafts.length > 0;
    list.replaceChildren(...view.entries.filter(visible).map(item => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.id = item.id;
      button.textContent = item.title;
      button.insertAdjacentHTML("beforeend", colorBadge(item.color));
      button.setAttribute("aria-pressed", String(item.id === view.editId));
      return button;
    }), ...view.drafts.filter(visible).map(draft => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.draft = draft.slot;
      button.textContent = "Resume draft · " + (draft.title || "Untitled prompt");
      button.insertAdjacentHTML("beforeend", colorBadge(draft.color));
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
    setButtonColor(colorButton, recovered ? recovered.color : entry?.color);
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
    const local = byId("vaultLocalhost"), offer = byId("vaultDeviceOffer");
    const enrolled = deviceBinding(view.vault.id);
    const offering = view.offerDevice && view.canUseDevice && !enrolled;
    offer.hidden = !offering;
    deviceSetup.className = offering ? "btn primary small" : "mini-btn";
    if (offering) offer.prepend(deviceSetup);
    else byId("vaultSecurityActions").insertBefore(deviceSetup, local);
    deviceSetup.hidden = !enrolled && !view.canUseDevice;
    deviceSetup.textContent = enrolled ? "Disable device unlock" : touchId ? "Use Touch ID on this Mac" : "Use a passkey on this device";
    local.hidden = true;
    if (!enrolled && !touchId && location.hostname === "127.0.0.1" && window.PublicKeyCredential) {
      const url = new URL("/", location.href); url.hostname = "localhost";
      local.href = url.href; local.hidden = false;
      return;
    }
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
          if (original && original.title === draft.title && original.content === draft.content && cleanColor(original.color) === cleanColor(draft.color)) {
            if (localStorage.getItem(slot) === stored) localStorage.removeItem(slot);
          } else view.drafts.push({ ...draft, slot, stored });
        } catch { if (current === view) status("A recovery draft could not be opened.", true); }
      }
    } catch { if (current === view) status("Draft recovery storage is unavailable.", true); }
    if (current !== view) return;
    controls.disabled = false;
    if (view.capture) {
      // Give this selection a separate encrypted draft. Leave earlier drafts intact.
      showEditor(view, null, view.capture);
      view.capture = null;
      rememberDraft();
    } else if (view.drafts.length === 1) resumeDraft(view, view.drafts[0]);
    else { showList(view); (byId("vaultDeviceOffer").hidden ? byId("vaultNew") : deviceSetup).focus(); }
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
    if (view.closeOnFinish) { lock(); return; }
    byId("vaultWorkspace").removeAttribute("data-capture");
    showList(view);
    byId("vaultNew").focus();
  }

  byId("privatePromptsBtn").addEventListener("click", () => open());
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
  byId("vaultMethod").addEventListener("change", () => authFields(current, Boolean(current.changing)));
  byId("vaultChangeCredential").addEventListener("click", () => {
    current.changing = true;
    byId("vaultMethod").value = current.vault.method;
    byId("vaultWorkspace").hidden = true;
    authFields(current);
    auth.hidden = false;
    status("");
    oldSecret.focus();
  });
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
  function leaveAuth(view) {
    const wasChanging = view.changing;
    view.changing = false;
    view.backup = null;
    authFields(view);
    auth.hidden = Boolean(view.key);
    byId("vaultWorkspace").hidden = !view.key;
    status("");
    (wasChanging ? byId("vaultChangeCredential") : view.key ? byId("vaultRestore") : secret).focus();
  }
  byId("vaultRestoreCancel").addEventListener("click", () => leaveAuth(current));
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
      leaveAuth(view);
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
      } else if (!view.vault || view.changing) {
        const method = byId("vaultMethod").value;
        if (method === "pin" && !/^\d{8,16}$/.test(value)) throw new Error("Use a PIN of 8–16 digits.");
        if (!value) throw new Error("Enter a password.");
        if (value !== confirmation.value) throw new Error("The two entries must match.");
        if (view.changing) {
          try { await unlockWithSecret(view.vault, oldSecret.value); }
          catch {
            oldSecret.value = "";
            setSecretVisibility(oldSecret, false);
            throw new Error("The current password or PIN didn’t match.");
          }
          const updated = await wrapVaultKey(view.vault, view.key, method, value);
          await persist(view, updated);
          if (current === view) { leaveAuth(view); status(method === "pin" ? "PIN changed." : "Password changed."); }
          return;
        }
        const { key, vault } = await createVault(method, value);
        await persist(view, vault);
        view.offerDevice = true;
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
  byId("vaultSkipDevice").addEventListener("click", () => {
    current.offerDevice = false; deviceOptions(current); byId("vaultNew").focus();
  });
  deviceSetup.addEventListener("click", () => run(async view => {
    const id = view.vault.id, enrolled = deviceBinding(id);
    if (enrolled) await disableDevice(id);
    else await enableDevice(id, view.key, view.controller.signal);
    if (current !== view) return;
    view.offerDevice = false;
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
    if (await mayDiscard() && current === view) { status("Draft discarded."); finishEditing(view); }
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    run(async view => {
      const entry = { id: view.draft.id, title: title.value.trim(), content: content.value, ...colorField(colorButton.value) };
      if (!entry.title || !entry.content.trim()) throw new Error("Enter a name and prompt.");
      const entries = view.editId ? view.entries.map(item => item.id === view.editId ? entry : item) : [...view.entries, entry];
      await writeEntries(view, entries);
      if (view.filterColor !== cleanColor(entry.color)) view.filterColor = null;
      if (current === view) { status("Private prompt saved."); finishEditing(view); }
    });
  });
  const clearPrivate = byId("clearPrivateClipboard");
  const nativeCopy = Boolean(window.webkit?.messageHandlers?.promptKeeper);
  clearPrivate.checked = localStorage.getItem("promptKeeper.clearPrivate") === "on";
  byId("clipboardHint").hidden = nativeCopy || !clearPrivate.checked;
  clearPrivate.onchange = () => {
    localStorage.setItem("promptKeeper.clearPrivate", clearPrivate.checked ? "on" : "off");
    byId("clipboardHint").hidden = nativeCopy || !clearPrivate.checked;
  };
  let clearTimer;
  const fingerprint = async text => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).join(".");
  function scheduleClear(digest) {
    clearTimeout(clearTimer);
    clearTimer = setTimeout(async () => {
      try {
        if (!document.hasFocus() || !clearPrivate.checked) return;
        if ((await navigator.permissions.query({ name: "clipboard-read" })).state !== "granted") return;
        if (await fingerprint(await navigator.clipboard.readText()) === digest) await navigator.clipboard.writeText("");
      } catch { /* The browser may have revoked clipboard access. */ }
    }, 60000);
  }
  byId("vaultCopy").addEventListener("click", () => run(async view => {
    const shouldClear = clearPrivate.checked;
    const text = content.value;
    const copied = await copyText(text, "Private prompt", shouldClear);
    if (copied && shouldClear && !nativeCopy) scheduleClear(await fingerprint(text));
    if (current === view) status(copied ? "Private prompt copied." : "Clipboard unavailable.", !copied);
  }));
  byId("vaultDelete").addEventListener("click", () => run(async view => {
    if (!await confirmAction("Delete this private prompt?", "This removes it from the encrypted vault.", "Delete prompt") || current !== view) return;
    await writeEntries(view, view.entries.filter(item => item.id !== view.editId));
    if (current === view) { finishEditing(view); status("Private prompt deleted."); }
  }));
  return { capture: open };
}
