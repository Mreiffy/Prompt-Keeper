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
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  $("saveLocation").hidden = $("guideBack").hidden = standalone;
  if (standalone) $("pairHelp").textContent = "Keep Tailscale on. On your computer, open Workspace settings → Manage iPhone. Choose Replace phone, then Enter a code instead. This replaces the Safari connection.";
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
  // The guide reads the same grant, capability checks and saved record as
  // settings. No separate setup flag or remembered copy of the selection.
  function preferences(view) {
    const home = view === "home", guided = view !== "settings";
    $("setupPanel").hidden = !guided;
    $("settingsPanel").hidden = guided;
    $("home").hidden = !home;
    $("homeHint").textContent = unlocked
      ? "Your saved copy can stay in Safari. The app icon may need its own pairing and offline copy."
      : "Want an app icon? Add it before saving offline. Safari and the icon can store separate copies.";
    $("guideOffline").hidden = home;
    $("prefTitle").textContent = !guided ? "iPhone settings" : home && !unlocked ? "iPhone connected" : "Setup guide";
    $("done").textContent = guided && !unlocked ? "Skip" : "Done";
    $("offlineStatus").textContent = $("guideChange").textContent = "";
    settings();
    if (!$("preferences").open) $("preferences").showModal();
    $("prefTitle").focus();
    $("preferences").scrollTop = 0;
  }
  const welcome = () => preferences(standalone || unlocked ? "offline" : "home");
  $("settings").onclick = () => preferences("settings");
  $("setupGuide").onclick = welcome;
  $("continueSafari").onclick = () => preferences("offline");
  $("guideBack").onclick = () => preferences("home");
  $("done").onclick = () => $("preferences").close();
  $("guideCheck").onclick = async () => {
    $("guideCheck").disabled = true;
    $("guideHint").textContent = "Checking access…";
    await refresh();
    $("guideCheck").disabled = false;
    if (live && $("preferences").open) settings();
  };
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
      : !allowed ? "On your computer, choose Manage iPhone, turn on “Allow an encrypted offline copy” and choose Save access."
      : !available ? "Open this page in Safari with website storage enabled."
      : !live.prompts.length ? "On your computer, choose Manage iPhone, select at least one prompt and choose Save access."
      : "Use " + count(live.prompts.length) + " without your computer. The copy is encrypted and expires " + when(live.until) + ".";
    if ($("setupPanel").hidden || !$("home").hidden) return;
    $("done").textContent = ready || !allowed ? "Done" : "Skip";
    if (ready) {
      $("guideTitle").textContent = live ? "Offline copy saved" : "You’re using your offline copy";
      $("guideNote").textContent = live ? "To erase it, choose Remove copy in Prompt Keeper settings."
        : "You can view, fill and copy prompts here. Reconnect for live changes. To erase this copy, choose Remove copy in settings.";
    } else if (allowed) {
      $("guideTitle").textContent = "Use prompts offline";
      $("guideNote").textContent = "Offline access is view only. You’ll need a live connection to edit or update prompts.";
    } else {
      $("guideTitle").textContent = "Live access is ready";
      $("guideNote").textContent = "Prefer to stay live? Tap Done. Keep Tailscale on and your computer awake.";
    }
    $("guideHint").textContent = $("offlineHint").textContent;
    $("guideTest").hidden = !ready || !live;
    $("guideSave").hidden = $("saveOffline").hidden || $("saveOffline").disabled;
    $("guideCheck").hidden = ready || !$("guideSave").hidden || (allowed && !available);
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
      const message = $("setupPanel").hidden ? $("offlineStatus") : $("guideChange");
      message.textContent = "Prompts or access changed. Check your selection and try again.";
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
      $("guideChange").textContent = "";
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
  $("guideSave").onclick = $("saveOffline").onclick = async () => {
    const passkey = await passkeys;
    if (!live?.offlineGrant || !live.prompts.length || unlocked || !$("preferences").open) return;
    $("copyScope").textContent = count(live.prompts.length) + " · View only offline until " + when(live.until) + ".";
    $("protectStatus").textContent = "";
    $("guideChange").textContent = "";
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
  $("guideLock").onclick = $("lockInSettings").onclick = $("lockNow").onclick = () => { lock(); channel?.postMessage("lock"); };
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
    initialize, setLive, lock, check, cancel, welcome,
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
