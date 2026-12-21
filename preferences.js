import { appFetch as fetch } from "./browser-access.js";
import { isCommand } from "./template.js";

const $ = id => document.getElementById(id);
export function setupPreferences({ prompts, headers, toast, onAccessChange }) {
  const dialog = $("agentDialog"), mode = $("agentMode"), items = $("agentItems"), status = $("agentStatus");
  const save = $("agentSave");
  let ids = new Set(), generation = 0, readSequence = 0;
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("prompt-keeper-agent-access") : null;
  function publish(access) {
    $("agentSummary").textContent = access
      ? { off:"MCP is off", regular:"All regular prompts", selected:access.ids.length + " selected" }[access.mode]
      : "Agent access unavailable";
    onAccessChange(access);
  }
  async function refresh() {
    const sequence = ++readSequence;
    try {
      const response = await fetch("/api/agent-access");
      if (!response.ok) throw new Error();
      const access = await response.json();
      if (sequence === readSequence) publish(access);
      return access;
    } catch {
      if (sequence === readSequence) publish(null);
      return null;
    }
  }
  // Broadcast invalidation only. Each window checks its own authorized session.
  if (channel) channel.onmessage = refresh;
  window.addEventListener("focus", refresh);
  function showMode() {
    $("agentSelection").hidden = mode.value !== "selected";
    status.textContent = mode.value === "selected" ? ids.size + " selected" : "";
  }
  function showItems() {
    const term = $("agentFilter").value.trim().toLowerCase();
    const matches = prompts().filter(p => !p.deletedAt && [p.title, p.collection, p.shortcut].join(" ").toLowerCase().includes(term));
    items.replaceChildren();
    for (const p of matches) {
      const row = document.createElement("label"), box = document.createElement("input");
      row.className = "check-line";
      box.type = "checkbox"; box.value = p.id; box.checked = ids.has(p.id);
      row.append(box, (isCommand(p) ? "Command · " : "") + p.title);
      items.append(row);
    }
    if (!matches.length) items.textContent = "No matching items";
  }
  items.onchange = event => {
    const box = event.target;
    if (box.checked) ids.add(box.value); else ids.delete(box.value);
    showMode();
  };
  mode.onchange = showMode;
  $("agentFilter").oninput = showItems;
  $("agentClose").onclick = () => dialog.close();
  async function open() {
    const current = ++generation;
    dialog.showModal();
    save.disabled = mode.disabled = true;
    $("agentSelection").hidden = true; items.replaceChildren();
    status.textContent = "Loading…";
    try {
      const access = await refresh();
      if (!access) throw new Error();
      if (current !== generation) return;
      const available = new Set(prompts().filter(p => !p.deletedAt).map(p => p.id));
      ids = new Set(access.ids.filter(id => available.has(id)));
      mode.value = access.mode;
      $("agentFilter").value = "";
      save.disabled = mode.disabled = false;
      showMode(); showItems(); mode.focus();
    } catch { status.textContent = "Couldn’t load agent access. Try again."; }
  }
  $("manageAgents").onclick = $("chatAgents").onclick = $("itemAgentAccess").onclick = open;
  $("agentForm").onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    const access = { mode: mode.value, ids: [...ids] };
    try {
      const response = await fetch("/api/agent-access", { method:"PUT", headers:headers(), body:JSON.stringify(access) });
      if (!response.ok) throw new Error();
      ++readSequence;
      publish(await response.json());
      channel?.postMessage("refresh");
      dialog.close(); toast("Agent access saved");
    } catch { status.textContent = "Couldn’t save. Check the connection and retry."; }
    finally { save.disabled = false; }
  };
  return { refresh };
}

export function setupUpdates(version) {
  const pref = $("autoUpdate"), button = $("checkUpdate"), status = $("updateStatus");
  const key = "promptKeeper.updates";
  pref.checked = localStorage.getItem(key) === "on";
  function display(result) {
    const available = result.available && result.latest !== version;
    $("settingsBtn").classList.toggle("update-ready", available);
    $("settingsBtn").title = available ? "Workspace settings · Update available" : "Workspace settings";
    status.parentElement.hidden = false;
    status.textContent = available ? `Version ${result.latest} is available.` : "You’re up to date.";
  }
  async function check(manual = false) {
    if (button.disabled || (!manual && !pref.checked)) return;
    button.disabled = true;
    if (manual) {
      status.parentElement.hidden = false;
      status.textContent = "Checking GitHub…";
    }
    try {
      const response = await fetch("/api/update");
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (manual || pref.checked) display(result);
      if (pref.checked) localStorage.setItem(key + ".result", JSON.stringify({ ...result, version, time: Date.now() }));
    } catch {
      if (manual) status.textContent = "Couldn’t check GitHub. Try again or view the releases.";
    } finally { button.disabled = false; }
  }
  function daily() {
    if (!pref.checked) return;
    let last;
    try { last = JSON.parse(localStorage.getItem(key + ".result")); } catch {}
    if (last?.version === version && Date.now() - last.time < 86400000) {
      if (last.available) display(last);
    } else void check();
  }
  button.onclick = () => check(true);
  pref.onchange = () => {
    localStorage.setItem(key, pref.checked ? "on" : "off");
    if (pref.checked) daily();
    else {
      localStorage.removeItem(key + ".result");
      $("settingsBtn").classList.remove("update-ready");
      $("settingsBtn").title = "Workspace settings";
      status.parentElement.hidden = true;
    }
  };
  daily();
  setInterval(daily, 3600000);
}

export function setupPortable({ headers, review, native }) {
  const panel = $("portablePanel"), form = $("portableForm"), restore = $("portableReview"), status = $("portableStatus");
  const password = $("backupPassword"), confirmation = $("backupConfirm");
  let busy = false;
  function reset() {
    form.reset(); restore.reset();
    password.type = confirmation.type = "password";
  }
  async function request(input) {
    if (busy) return;
    busy = true;
    const controls = panel.querySelectorAll("button, input");
    controls.forEach(c => c.disabled = true);
    status.textContent = input ? "Working…" : "Checking destination…";
    try {
      const response = await fetch("/api/portable", input ? { method:"POST", headers:headers(), body:JSON.stringify(input) } : {});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn’t open backups.");
      reset();
      if (data.backup) {
        $("portableRestore").open = false;
        status.textContent = "Encrypted backup verified.";
        if ($("backupsDialog").open) await review(data.backup.id);
        return;
      }
      form.hidden = data.enabled;
      $("portableEnabled").hidden = !data.enabled;
      $("portableLocation").textContent = data.enabled ? data.folder + (data.includeVault ? " · Includes a separate vault backup when available" : "") : "";
      status.textContent = data.warning || (data.enabled ? "Last copy " + new Date(data.last).toLocaleString() : "Daily folder backups are off.");
    } catch (error) {
      status.textContent = error.message;
      status.scrollIntoView({ block: "nearest" });
    } finally {
      controls.forEach(c => c.disabled = false);
      busy = false;
    }
  }
  panel.ontoggle = () => { if (panel.open) void request(); else reset(); };
  $("backupsDialog").addEventListener("close", () => { reset(); panel.open = false; $("portableRestore").open = false; });
  $("chooseFolder").hidden = !window.webkit?.messageHandlers?.promptKeeper;
  $("chooseFolder").onclick = () => native({ type:"chooseBackupFolder" });
  $("showBackupPassword").onchange = e => { password.type = confirmation.type = e.target.checked ? "text" : "password"; };
  form.onsubmit = event => {
    event.preventDefault();
    if (password.value !== confirmation.value) { status.textContent = "Passwords don’t match."; confirmation.focus(); return; }
    void request({ action:"enable", folder:$("backupFolder").value, includeVault:$("includePrivate").checked, password:password.value });
  };
  $("portableNow").onclick = () => request({ action:"now" });
  $("portableOff").onclick = () => request({ action:"disable" });
  restore.onsubmit = async event => {
    event.preventDefault();
    const file = $("portableFile").files[0];
    try {
      if (!file || file.size > 120000000) throw new Error();
      const archive = JSON.parse(await file.text());
      await request({ action:"review", archive, password:$("portableSecret").value });
    } catch { status.textContent = "Choose a .pkbackup file up to 120 MB."; }
  };
}
