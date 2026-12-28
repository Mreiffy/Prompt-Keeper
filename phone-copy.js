import { openEntries, passkeysAvailable, sealEntries } from "./encryption.js";
import { expired, installShell, loadOffline, protectOffline, removeOffline, removeShell, saveOffline, unlockOffline } from "./phone-offline.js";

const $ = id => document.getElementById(id);
const when = time => new Date(time).toLocaleString(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const count = n => n + (n === 1 ? " prompt" : " prompts");

function passwordToggle(button, ...fields) {
  const show = visible => {
    for (const field of fields) field.type = visible ? "text" : "password";
    button.setAttribute("aria-pressed", String(visible));
    button.setAttribute("aria-label", (visible ? "Hide" : "Show") + (fields.length > 1 ? " passwords" : " password"));
  };
  button.onpointerdown = event => event.preventDefault();
  button.onclick = () => show(fields[0].type === "password");
  return () => show(false);
}

export function setupOffline({ download, refresh, failed, lockWorkspace, openCopy, forget, expire, removed, onForget, draft }) {
  const password = $("newSecret"), confirmPassword = $("confirmSecret"), secret = $("unlockSecret");
  const hideNew = passwordToggle($("showNew"), password, confirmPassword);
  const hideUnlock = passwordToggle($("showUnlock"), secret);
  const passkeys = passkeysAvailable().catch(() => false);
  let record, unlocked, live, operation, expiryTimer, idleTimer, pendingDraft;
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("prompt-keeper-phone") : null;

  function cancel() {
    operation?.abort();
    operation = null;
    $("protectForm").reset();
    $("unlockForm").reset();
    $("unlockPasskey").disabled = $("unlockForm").querySelector("button[type=submit]").disabled = false;
    $("unlockStatus").textContent = "";
    hideNew();
    hideUnlock();
    $("protection").close();
  }

  function touch() {
    clearTimeout(idleTimer);
    if (unlocked) idleTimer = setTimeout(() => lock(), 5 * 60_000);
  }
  function check() {
    if (!record || !expired(record)) return true;
    expire();
    return false;
  }
  function schedule() {
    clearTimeout(expiryTimer);
    if (record && check()) expiryTimer = setTimeout(schedule, Math.max(1, record.until - Date.now()));
  }
  function lock(message = "") {
    if (!record || !check()) return;
    // A live edit can survive a lock in this tab. Never add drafts to the
    // offline library or restore them before rechecking desktop permission.
    const editing = draft();
    if (editing && unlocked) pendingDraft = sealEntries(record.id + "/live-draft", unlocked.key, editing).catch(() => null);
    cancel();
    unlocked = live = null;
    touch();
    lockWorkspace();
    $("locked").hidden = false;
    $("join").hidden = $("workspace").hidden = true;
    $("lockHint").textContent = "Encrypted on this iPhone\nExpires " + when(record.until) + ".";
    $("unlockStatus").textContent = message;
    $("unlockPasskey").hidden = record.method !== "passkey";
    $("unlockForm").hidden = record.method === "passkey";
    $("lockTitle").focus();
  }
  function reset() {
    cancel();
    record = unlocked = live = pendingDraft = null;
    clearTimeout(expiryTimer);
    clearTimeout(idleTimer);
    $("locked").hidden = true;
  }
  async function initialize(pairing) {
    try { record = await loadOffline(); } catch { return false; }
    if (!record) return false;
    if (expired(record)) { await expire(); return !pairing; }
    schedule();
    if (pairing) return false;
    lock();
    return true;
  }
  function settings() {
    const ready = !!unlocked;
    const allowed = !!live?.offlineGrant;
    const available = !!(navigator.serviceWorker && window.caches && window.indexedDB);
    $("saveOffline").hidden = ready || !allowed || !available;
    $("saveOffline").disabled = !live?.prompts.length;
    $("updateOffline").hidden = !ready || !allowed;
    $("removeOffline").hidden = $("lockInSettings").hidden = !ready;
    $("offlineHint").textContent = ready
      ? count(unlocked.snapshot.prompts.length) + " · Saved " + when(record.savedAt) + ". Expires " + when(record.until) + "." +
        (live && unlocked.snapshot.revision !== live.revision ? " Update to include recent changes." : "")
      : !allowed ? "On your computer, enable “Allow an encrypted offline copy” in iPhone access."
      : !available ? "Open this page in Safari with website storage enabled."
      : !live.prompts.length ? "Select a prompt on your computer to save it here."
      : "Use " + count(live.prompts.length) + " without your computer. The copy is encrypted and expires " + when(live.until) + ".";
  }
  async function discard() {
    const old = record;
    cancel();
    clearTimeout(expiryTimer);
    record = unlocked = pendingDraft = null;
    touch();
    await removeOffline(old);
    channel?.postMessage("removed");
    settings();
    removed();
  }
  function setLive(data) {
    if (data && live && data.revision !== live.revision && (operation || $("protection").open)) {
      const wasOpen = $("protection").open;
      cancel();
      if (wasOpen) $("preferences").showModal();
      $("offlineStatus").textContent = "Prompts or access changed. Check your selection and try again.";
    }
    live = data;
    if (record && data) {
      const visible = new Set(data.prompts.map(p => p.id));
      // A new approval, a scope reduction or one deleted item invalidates the
      // whole copy. Never keep using a prompt after learning it was removed.
      if (!unlocked || data.offlineGrant !== unlocked.snapshot.offlineGrant || data.until !== record.until ||
          unlocked.snapshot.prompts.some(p => !visible.has(p.id))) {
        void discard().catch(() => expire());
        return;
      }
    }
    if (data && !data.offlineGrant) cancel();
    settings();
  }
  async function unlock() {
    if (operation || !record || !check()) return;
    const task = operation = new AbortController();
    $("unlockStatus").textContent = "Unlocking…";
    $("unlockPasskey").disabled = $("unlockForm").querySelector("button[type=submit]").disabled = true;
    try {
      const result = await unlockOffline(record, secret.value, task.signal);
      if (task.signal.aborted || !check() || document.hidden) return;
      unlocked = result;
      touch();
      await openCopy(result.snapshot);
    } catch {
      if (!task.signal.aborted && check()) {
        $("unlockStatus").textContent = record.method === "passkey"
          ? "Couldn’t unlock. Use the passkey that protected this copy."
          : "Couldn’t unlock. Check your offline password and try again.";
      }
    } finally {
      if (operation === task) {
        operation = null;
        secret.value = "";
        hideUnlock();
        $("unlockPasskey").disabled = $("unlockForm").querySelector("button[type=submit]").disabled = false;
      }
    }
  }

  async function save(method) {
    if (!live?.offlineGrant || operation) return;
    if (method === "password" && (!password.value.trim() || password.value !== confirmPassword.value)) {
      $("protectStatus").textContent = password.value.trim() ? "Passwords don’t match. Try again." : "Enter a password.";
      return;
    }
    const task = operation = new AbortController();
    const status = $(unlocked ? "offlineStatus" : "protectStatus");
    const selection = live;
    const buttons = document.querySelectorAll("#protectForm button, #savePasskey, #usePassword, #updateOffline");
    for (const button of buttons) button.disabled = true;
    status.textContent = "Preparing encrypted copy…";
    try {
      const protection = unlocked ? { key: unlocked.key, protection: record }
        : await protectOffline(method, password.value, task.signal);
      task.signal.throwIfAborted();
      // Install the static files first, then request a fresh authorized copy.
      await installShell();
      task.signal.throwIfAborted();
      const data = await download(selection.revision);
      if (data.offlineGrant !== selection.offlineGrant || live?.revision !== selection.revision)
        throw Object.assign(new Error(), { status: 409 });
      const next = await saveOffline(protection, data, record, task.signal);
      if (task.signal.aborted) return;
      record = next.record;
      if (!check()) return;
      unlocked = next;
      schedule();
      touch();
      channel?.postMessage("saved");
      $("protection").close();
      $("offlineStatus").textContent = "Saved on this iPhone.";
      if (!$("preferences").open) $("preferences").showModal();
      settings();
    } catch (error) {
      if (task.signal.aborted) return;
      if (error.status === 401) return failed(error);
      if ([403, 409].includes(error.status)) {
        status.textContent = "Access or prompts changed. Check the selection and try again.";
        void refresh();
      } else if (error.status === 413) status.textContent = "This copy is too large. Choose fewer prompts on your computer.";
      else if (method === "passkey" && error.name === "NotAllowedError") status.textContent = "Passkey setup canceled. Try again or use a password.";
      else status.textContent = method === "passkey" ? "Couldn’t save with this passkey. Try a password instead."
        : "Couldn’t save offline. Check your connection and available Safari storage, then try again.";
    } finally {
      if (operation === task) operation = null;
      if (!record && !await loadOffline().catch(() => true)) await removeShell().catch(() => {});
      for (const button of buttons) button.disabled = false;
      password.value = confirmPassword.value = "";
      hideNew();
    }
  }
  $("saveOffline").onclick = async () => {
    const passkey = await passkeys;
    if (!live?.offlineGrant || !$("preferences").open) return;
    $("copyScope").textContent = count(live.prompts.length) + " · View only offline until " + when(live.until) + ".";
    $("protectStatus").textContent = "";
    $("passkeyChoice").hidden = !passkey;
    $("protectForm").hidden = passkey;
    $("preferences").close();
    $("protection").showModal();
    $("protection").scrollTop = 0;
  };
  $("usePassword").onclick = () => {
    $("passkeyChoice").hidden = true;
    $("protectForm").hidden = false;
    $("protectStatus").textContent = "";
    password.focus();
  };
  $("protection").oncancel = event => { event.preventDefault(); $("cancelProtect").click(); };
  $("cancelProtect").onclick = () => { cancel(); $("preferences").showModal(); };
  $("protectForm").onsubmit = event => { event.preventDefault(); void save("password"); };
  $("savePasskey").onclick = () => save("passkey");
  $("updateOffline").onclick = () => save("update");
  $("unlockForm").onsubmit = event => { event.preventDefault(); void unlock(); };
  $("unlockPasskey").onclick = unlock;
  $("eraseLocked").onclick = forget;
  $("lockInSettings").onclick = $("lockNow").onclick = () => { lock(); channel?.postMessage("lock"); };
  $("removeOffline").onclick = async () => {
    if (!confirm("Remove the encrypted copy from this iPhone? Your computer’s library stays unchanged.")) return;
    try { await discard(); $("offlineStatus").textContent = "Offline copy removed."; }
    catch { await expire(); }
  };
  for (const event of ["pointerdown", "keydown", "input"]) document.addEventListener(event, touch, { passive: true });
  if (channel) channel.onmessage = e => {
    if (e.data === "lock") { if (unlocked) lock(); }
    else if (e.data === "forgotten") {
      reset();
      lockWorkspace();
      onForget();
    } else if (e.data === "removed") {
      // The worker may already be gone and the computer unreachable.
      reset();
      removed(true);
    } else if (e.data === "saved") {
      reset();
      lockWorkspace();
      void initialize(false).then(found => { if (!found) removed(true); });
    }
  };
  return {
    initialize, setLive, lock, check, cancel,
    get saved() { return !!record; },
    get snapshot() { return unlocked?.snapshot; },
    reset,
    forgotten() { channel?.postMessage("forgotten"); },
    get hasDraft() { return !!pendingDraft; },
    async getDraft() {
      if (!unlocked || !pendingDraft || !live?.edit) return null;
      const saved = pendingDraft, owner = unlocked;
      const contents = await saved;
      if (!contents || owner !== unlocked) return null;
      const result = await openEntries({ id: owner.record.id + "/live-draft", contents }, owner.key);
      if (unlocked !== owner || pendingDraft !== saved || !live?.edit) return null;
      pendingDraft = null;
      return result;
    },
  };
}
