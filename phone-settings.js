import { appFetch } from "./browser-access.js";
import { isCommand } from "./template.js";

const issues = {
  missing: "Install Tailscale on this computer and your iPhone, then sign in.",
  offline: "Open Tailscale on this computer. Sign in and turn it on.",
  account: "Connect using a personal Tailscale device with a user account.",
  https: "In Tailscale’s DNS settings, enable MagicDNS and HTTPS certificates.",
  busy: "Tailscale is using ports 8443 and 9443. Free one to continue.",
  unavailable: "Couldn’t start private HTTPS. Check Tailscale and your Serve permissions.",
  selection: "Check your selection. Some prompts may have changed.",
  changed: "Access changed in another window. Reopen iPhone access to check it.",
};

export function setupPhone({ headers, prompts, selected, confirmAction, refreshLibrary }) {
  const el = suffix => document.getElementById("phone" + suffix);
  const dialog = el("Dialog"), form = el("Form"), mode = el("Mode"), edit = el("Edit"), offline = el("Offline");
  const button = el("Start"), status = el("Status"), filter = el("Filter");
  const chosen = new Set();
  let session = { state: "off" }, busy = false, ready = false, timer, generation = 0;
  const post = async data => {
    const response = await appFetch("/api/phone", { method: "POST", headers: headers(), body: JSON.stringify(data) });
    if (!response.ok) throw new Error();
    return response.json();
  };
  function clearCode() {
    el("QR").removeAttribute("src");
    el("QR").hidden = true;
    el("Manual").open = false;
    el("Manual").hidden = true;
    el("PIN").textContent = "";
    el("URL").textContent = "";
  }
  function enableSubmit() {
    const count = chosen.size;
    el("Count").textContent = count + " selected";
    button.disabled = busy || !ready || (mode.value === "selected" && !count && !edit.checked);
    el("Retry").disabled = el("Replace").disabled = busy;
    el("OfflineHint").hidden = !offline.checked && !session.offline;
    el("OfflineHint").textContent = (offline.checked ? "In iPhone settings, choose Save offline. " : "") +
      "A disconnected phone can use its copy until this pairing expires, even if you turn access off.";
    el("ScopeHint").textContent = (mode.value === "regular" ? "Includes future regular prompts. " : "") +
      "Private prompts, terminal commands, notes and history stay on this computer." +
      (edit.checked ? " New prompts follow your agent access settings." : "");
  }
  function renderItems() {
    el("Selection").hidden = mode.value !== "selected";
    const root = el("Items");
    root.replaceChildren();
    if (!el("Selection").hidden) {
      const query = filter.value.trim().toLowerCase();
      for (const p of prompts()) {
        if (isCommand(p) || p.deletedAt || !p.title.toLowerCase().includes(query)) continue;
        const row = document.createElement("label"), input = document.createElement("input");
        row.className = "check-line";
        input.type = "checkbox";
        input.value = p.id;
        input.checked = chosen.has(p.id);
        row.append(input, p.title);
        root.append(row);
      }
      if (!root.childElementCount) root.textContent = query ? "No matching prompts." : "No regular prompts yet.";
    }
    enableSubmit();
  }
  function initializeScope() {
    const item = selected();
    const ids = session.ids || (item && !item.deletedAt && !isCommand(item) ? [item.id] : []);
    chosen.clear();
    for (const id of ids) chosen.add(id);
    edit.checked = !!session.edit;
    offline.checked = !!session.offline;
    mode.value = session.mode || "selected";
    el("Duration").hidden = session.state !== "off";
    el("Days").value = String(session.days || 1);
    filter.value = "";
    renderItems();
  }
  function showCheck(problem) {
    ready = !problem;
    el("Retry").hidden = ready;
    el("Check").textContent = issues[problem] || "Tailscale is ready. You can turn access off at any time.";
    enableSubmit();
  }
  function display(next, reset = false) {
    const changed = next.state !== session.state || next.session !== session.session;
    session = next;
    const paired = next.state === "paired", pairing = next.state === "pairing", off = next.state === "off";
    el("Indicator").hidden = off;
    el("Settings").textContent = off ? "Connect iPhone" : "Manage iPhone";
    el("Summary").textContent = off ? "Pair over Tailscale and choose offline access."
      : paired ? "Paired · " + (next.edit ? "Can edit" : "View only") + (next.offline ? " · Offline allowed" : "") : "Waiting for iPhone";
    clearTimeout(timer);
    if (!off || dialog.open) timer = setTimeout(refresh, pairing || next.state === "starting" ? 1500 : 12_000);
    if (!dialog.open || (!changed && !reset)) return;
    clearCode();
    el("Intro").hidden = !off;
    el("Pair").hidden = !pairing;
    el("Active").hidden = !paired;
    el("Actions").hidden = off;
    el("Replace").hidden = !paired && !pairing;
    el("Replace").textContent = paired ? "Replace phone" : "New code";
    button.textContent = paired ? "Save access" : "Start pairing";
    form.hidden = !off && !paired;
    status.textContent = next.state === "starting" ? "Starting private HTTPS…" : "";
    if (paired) {
      ready = true;
      el("Until").textContent = (next.edit ? "Can edit" : "View only") + " · Turns off " +
        new Date(next.until).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    }
    if (pairing) {
      el("Pair").querySelector("h3").textContent = "Waiting for your iPhone";
      el("Expires").textContent = "Choose New code to show a fresh QR code.";
    }
    if (!form.hidden) initializeScope();
    if (off) void check();
  }
  async function refresh() {
    if (busy) return;
    const checkId = ++generation;
    try {
      const response = await appFetch("/api/phone");
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (checkId !== generation) return;
      const wasPaired = session.state === "paired";
      display(data);
      if (wasPaired || data.state === "paired") refreshLibrary();
    } catch {
      if (checkId !== generation) return;
      if (dialog.open) status.textContent = "Can’t check access. Reopen the desktop app to try again.";
      if (session.state !== "off" || dialog.open) timer = setTimeout(refresh, 5000);
    }
  }
  async function check() {
    ready = false;
    el("Retry").hidden = true;
    el("Check").textContent = "Checking Tailscale…";
    enableSubmit();
    const id = ++generation;
    try {
      const result = await post({ action: "check" });
      if (id !== generation || !dialog.open) return;
      if (result.state !== "off") display(result);
      else showCheck(result.problem);
    } catch { if (id === generation) showCheck("unavailable"); }
  }
  async function showCode(result) {
    el("Manual").hidden = false;
    el("PIN").textContent = result.pin.slice(0, 4) + " " + result.pin.slice(4);
    el("URL").textContent = result.origin;
    el("Pair").querySelector("h3").textContent = "Scan with your iPhone camera";
    el("Expires").textContent = "One use · Code expires at " + new Date(result.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    try {
      const { renderSVG } = await import("./vendor/uqr-0.1.3.js");
      if (!dialog.open || session.session !== result.session || session.state !== "pairing") return;
      const svg = renderSVG(result.origin + "/#pair=" + result.secret, { border: 4 });
      el("QR").src = "data:image/svg+xml," + encodeURIComponent(svg);
      el("QR").hidden = false;
    } catch {
      el("Manual").open = true;
      el("Pair").querySelector("h3").textContent = "Connect in Safari";
    }
  }
  async function change(data) {
    if (busy) return;
    const hadOffline = session.state === "paired" && session.offline;
    busy = true;
    generation++;
    enableSubmit();
    status.textContent = data.action === "start" ? "Starting private HTTPS…" : "Updating access…";
    try {
      const result = await post({ ...data, session: session.session });
      if (result.problem) {
        status.textContent = issues[result.problem];
        if (data.action === "start" && !["selection", "changed"].includes(result.problem)) showCheck(result.problem);
        return;
      }
      const { secret, pin, ...next } = result;
      display(next, true);
      if (secret && dialog.open) await showCode(result);
      if (data.action === "update") status.textContent = "Access saved.";
      if (data.action === "stop") status.textContent = hadOffline ?
        "Live access is off. A saved copy can still be used until it expires. Remove it on the iPhone to erase it now." : "iPhone access is off.";
    } catch {
      status.textContent = "Can’t confirm the change. Reopen iPhone access to check it.";
    } finally {
      busy = false;
      enableSubmit();
      if (session.state !== "off" || dialog.open) {
        clearTimeout(timer);
        timer = setTimeout(refresh, session.state === "off" ? 12_000 : 1500);
      }
    }
  }
  function open() {
    dialog.showModal();
    display(session, true);
    if (session.state !== "off") void refresh();
  }
  el("Settings").onclick = el("Indicator").onclick = open;
  el("Close").onclick = () => dialog.close();
  dialog.onclose = () => { clearCode(); el("Items").replaceChildren(); };
  filter.oninput = mode.onchange = renderItems;
  filter.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  offline.onchange = edit.onchange = enableSubmit;
  el("Items").onchange = ({ target }) => {
    if (target.checked) chosen.add(target.value);
    else chosen.delete(target.value);
    enableSubmit();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!button.disabled) void change({ action: session.state === "paired" ? "update" : "start",
      mode: mode.value, ids: [...chosen], edit: edit.checked, offline: offline.checked, days: Number(el("Days").value) });
  };
  el("Stop").onclick = () => change({ action: "stop" });
  el("Replace").onclick = async () => {
    if (session.state === "paired" && !await confirmAction("Replace this phone?",
      "The current phone will lose live access. " + (session.offline ? "Its offline copy can remain until expiry. " : "") +
      "Scan the new code to reconnect.", "Replace phone")) return;
    void change({ action: "replace" });
  };
  el("Retry").onclick = check;
  el("Copy").onclick = async () => {
    try { await navigator.clipboard.writeText(el("URL").textContent); status.textContent = "Address copied."; }
    catch { status.textContent = "Select the address to copy it."; }
  };
  return { refresh };
}
