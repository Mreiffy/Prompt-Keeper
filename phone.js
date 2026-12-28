import { connectProfile, forgetProfile } from "./browser-access.js";
import { promptColors, colorName, colorBadge } from "./prompt-colors.js";
import { itemVariables, inputOptions, itemText } from "./template.js";
import { setupOffline } from "./phone-copy.js";
import { removeShell } from "./phone-offline.js";

const $ = id => document.getElementById(id);
const views = ["list", "reader", "compose"];
const pairing = new URLSearchParams(location.hash.slice(1)).get("pair");
history.replaceState(null, "", "/");
let token, revision, prompts = [], current, values, usable = false, view = "list";
let canEdit, agentVisible, dirty = false, saving = false, busy = false, requestId;
let limit = 60, listTop = 0, epoch = 0, refreshInFlight;
let offline = false, resumeTask, retryAfter = 0;
const entry = (tag, text, cls) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const announce = message => { $("notice").textContent = message; };
const actionIcon = name => {
  const icon = window.lucide.createElement(name === "star" ? window.lucide.Star : window.lucide.ChevronRight);
  icon.classList.add(name);
  icon.setAttribute("aria-hidden", "true");
  return icon;
};
window.lucide.createIcons();
$("saveLocation").hidden = $("home").hidden = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
$("share").hidden = !navigator.share;
$("labelColor").add(new Option("No color", ""));
for (const color of promptColors) $("labelColor").add(new Option(colorName(color), color));

const copies = setupOffline({
  download: revision => api("offline", { revision }),
  refresh, failed, lockWorkspace: resetWorkspace, forget, openCopy,
  draft: () => view === "compose" && dirty ? {
    item: current, requestId, title: $("title").value, content: $("content").value,
    color: $("labelColor").value, favorite: $("favorite").checked,
  } : null,
  onForget: () => landing("This computer was forgotten in another tab."),
  expire: () => endSession("This copy expired or the clock changed. Pair again to save a fresh copy."),
  removed(anotherTab) {
    if (offline || anotherTab) {
      resetWorkspace();
      landing("Offline copy removed. Reconnect when your computer is awake.", true);
    } else announce("Offline copy removed.");
  },
});

function landing(message, retry = false) {
  $("preferences").close();
  $("locked").hidden = true;
  $("join").hidden = false;
  $("workspace").hidden = true;
  $("joinNote").textContent = message;
  $("pair").hidden = $("pairHelp").hidden = retry;
  $("reconnect").hidden = !retry;
  $("forget").hidden = !retry;
  $("joinHeading").focus();
}
function resetWorkspace() {
  epoch++;
  resumeTask?.abort();
  resumeTask = null;
  offline = false;
  $("preferences").close();
  $("workspace").hidden = true;
  $("offlineBar").hidden = true;
  token = revision = current = values = null;
  canEdit = usable = false;
  listTop = 0;
  prompts = [];
  view = "list";
  dirty = false;
  $("editor").reset();
  $("query").value = "";
  $("favorites").setAttribute("aria-pressed", "false");
  for (const id of ["results", "name", "text", "meta", "fields", "colors", "notice", "missing", "offlineStatus",
    "savedTime", "connection", "offlineHint", "copyScope", "count"]) $(id).replaceChildren();
  $("filterLabel").querySelector("span").textContent = "All colors";
  $("count").removeAttribute("aria-label");
  $("conflict").hidden = true;
}
async function endSession(message) {
  resetWorkspace();
  copies.reset();
  try { await forgetProfile(); }
  catch { message = "Couldn’t erase local storage. Clear this site’s data in Safari to finish."; }
  copies.forgotten();
  await removeShell().catch(() => {});
  landing(message);
}

async function request(path, data, owner, signal) {
  const res = await fetch("/api/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Prompt-Keeper-Access": owner },
    redirect: "error", cache: "no-store", body: JSON.stringify(data), signal,
  });
  if (!res.ok) throw Object.assign(new Error(), { status: res.status });
  return res.json();
}
async function api(path, data = {}) {
  const owner = token;
  if (!owner || offline) throw new Error("Live connection required");
  const result = await request(path, data, owner, AbortSignal.timeout(12_000));
  if (owner !== token) throw new Error("Connection changed");
  return result;
}
function failed(error) {
  if (!token) return;
  if (error.status === 401 || error.status === 403) {
    void endSession("This connection ended. Get a new pairing code on your computer.");
  } else if (error.status === 404 && view !== "list") {
    revision = null;
    current = null;
    show("list");
    announce("This prompt is no longer available.");
    void refresh();
  } else if (copies.snapshot && view !== "compose" && (!error.status || error.status >= 500)) {
    openCopy(copies.snapshot, false);
  } else {
    landing("Can’t reach your computer. Check Tailscale and iPhone access in Prompt Keeper, then try again.", true);
  }
}
async function connect(code) {
  if (busy) return;
  busy = true;
  $("pair").querySelector("button").disabled = true;
  $("joinNote").textContent = "Connecting to your computer…";
  try {
    token = await connectProfile(code, AbortSignal.timeout(10_000));
    if (!token) return landing("Enter the code from Prompt Keeper on your computer.");
    revision = null;
    await refresh();
  } catch (err) {
    if (copies.saved) copies.lock("Couldn’t connect. Unlock your saved copy.");
    else if (err instanceof TypeError || err.name === "TimeoutError") landing("Check that both devices are online with Tailscale turned on.", true);
    else landing(code ? "That code didn’t work. Check the digits or get a new code." : "Get a new pairing code on your computer.");
  } finally {
    $("pair").reset();
    $("pair").querySelector("button").disabled = false;
    busy = false;
  }
}
$("pair").onsubmit = event => {
  event.preventDefault();
  const code = $("pin").value.replaceAll(" ", "");
  if (/^\d{8}$/.test(code)) void connect(code);
  else $("joinNote").textContent = "Enter all eight digits.";
};
$("reconnect").onclick = () => token ? refresh() : connect();
function forget() {
  if (!confirm("Clear the saved key, offline copy and any unsaved edits from this iPhone? Turn off access on your computer too.")) return;
  void endSession("Forgot this computer. Choose Replace phone on your computer to pair again.");
}
$("forget").onclick = forget;
$("disconnect").onclick = async () => {
  if (offline) return forget();
  if (!confirm("Disconnect this iPhone, remove its offline copy and turn off access on your computer?")) return;
  try { await api("disconnect"); }
  catch (err) { return failed(err); }
  await endSession("Disconnected. Start a new pairing on your computer to connect again.");
};
$("settings").onclick = () => {
  $("offlineStatus").textContent = "";
  $("preferences").showModal();
  $("preferences").scrollTop = 0;
};
$("done").onclick = () => $("preferences").close();

function toolbar() {
  $("lockNow").hidden = !offline;
  $("offlineBar").hidden = !offline;
  $("source").textContent = offline ? "Encrypted copy" : "Private connection";
  $("disconnect").textContent = offline ? "Forget this computer" : "Disconnect iPhone";
  $("brand").hidden = $("settings").hidden = view !== "list";
  $("new").hidden = !canEdit || view !== "list";
  $("back").hidden = view !== "reader";
  $("edit").hidden = !canEdit || view !== "reader";
  $("cancelEdit").hidden = view !== "compose";
  $("save").hidden = !canEdit || view !== "compose";
  for (const field of [$("title"), $("content")]) field.readOnly = !canEdit;
  $("labelColor").disabled = $("favorite").disabled = !canEdit;
}
function show(next) {
  epoch++;
  if (view === "list" && next !== "list") listTop = scrollY;
  view = next;
  if (view !== "compose") $("editor").reset();
  if (view === "list") {
    current = values = null;
    usable = false;
    for (const id of ["name", "text", "meta", "fields", "missing"]) $(id).replaceChildren();
  }
  announce("");
  toolbar();
  for (const name of views) $(name).hidden = name !== view;
  $("conflict").hidden = true;
  $(view).querySelector("h1").focus({ preventScroll: true });
  window.scrollTo(0, view === "list" ? listTop : 0);
}
function renderList() {
  const query = $("query").value.trim().toLowerCase(), color = $("colors").value;
  const favorites = $("favorites").getAttribute("aria-pressed") === "true";
  const matches = prompts.filter(p => (!favorites || p.favorite) && (color === "*" || p.color === color) &&
    [p.title, p.excerpt, p.collection].some(v => v.toLowerCase().includes(query)));
  const root = $("results");
  root.replaceChildren();
  for (const p of matches.slice(0, limit)) {
    const row = document.createElement("button");
    row.className = "entry";
    row.append(entry("strong", p.title));
    if (p.color) row.insertAdjacentHTML("beforeend", colorBadge(p.color));
    const collection = entry("small", p.collection);
    if (p.favorite) collection.prepend(actionIcon("star"), entry("span", "Favorite, ", "sr-only"));
    row.append(entry("span", p.excerpt, "excerpt"), collection, actionIcon("arrow"));
    row.onclick = () => read(p.id);
    root.append(row);
  }
  $("count").textContent = String(matches.length);
  $("count").setAttribute("aria-label", matches.length + (matches.length === 1 ? " prompt" : " prompts"));
  $("more").hidden = matches.length <= limit;
  $("empty").hidden = !!matches.length;
  $("clear").hidden = !prompts.length;
  $("empty").querySelector("h2").textContent = prompts.length ? "No matching prompts" : "No prompts yet";
  $("empty").querySelector("p").textContent = prompts.length ? "Try another search or clear your filters." :
    (canEdit ? "Tap New to save a prompt to your computer." : "Select prompts in iPhone access on your computer.");
  $("filterLabel").classList.toggle("selected", color !== "*");
  $("filterLabel").querySelector("span").textContent = color === "*" ? "All colors" : colorName(color);
}
function filters() {
  const select = $("colors"), previous = select.options.length ? select.value : "*";
  const used = new Set(prompts.map(p => p.color));
  select.replaceChildren(new Option("All colors", "*"));
  for (const id of [...promptColors, ""]) if (used.has(id)) select.add(new Option(colorName(id), id));
  if (used.has(previous)) select.value = previous;
  $("filterLabel").hidden = used.size < 2 && select.value === "*";
}
function resetFilters() {
  $("query").value = "";
  $("colors").value = "*";
  $("favorites").setAttribute("aria-pressed", "false");
  limit = 60;
  renderList();
}
$("query").oninput = $("colors").onchange = () => { limit = 60; renderList(); };
$("favorites").onclick = () => {
  $("favorites").setAttribute("aria-pressed", String($("favorites").getAttribute("aria-pressed") !== "true"));
  limit = 60;
  renderList();
};
$("clear").onclick = resetFilters;
$("more").onclick = () => { limit += 60; renderList(); };

function preview() {
  const missing = itemVariables(current).filter(name => !values[name]?.trim()).length;
  $("text").textContent = itemText(current, values);
  $("missing").classList.remove("success");
  $("missing").textContent = missing ? missing + (missing === 1 ? " input" : " inputs") + " to fill" : "";
  usable = !missing && !!$("text").textContent.trim();
  $("copy").disabled = $("share").disabled = !usable;
  $("copy").querySelector("span").textContent = "Copy prompt";
}
function renderReader(item, keepValues = false) {
  current = item;
  if (!keepValues) values = Object.create(null);
  $("name").textContent = current.title;
  $("meta").replaceChildren(entry("span", current.collection));
  $("meta").insertAdjacentHTML("beforeend", colorBadge(current.color));
  const options = inputOptions(current), names = itemVariables(current);
  $("fields").replaceChildren();
  $("variables").hidden = !names.length;
  for (const name of names) {
    const choices = options[name] || [], menu = choices.length > 1;
    const field = entry("label", name.replaceAll("_", " "));
    const control = document.createElement(menu ? "select" : "input");
    if (menu) for (const option of choices) control.add(new Option(option));
    control.autocomplete = "off";
    control.value = values[name] != null && (!menu || choices.includes(values[name])) ? values[name] : choices[0] || "";
    values[name] = control.value;
    control.oninput = () => { values[name] = control.value; preview(); };
    field.append(control);
    $("fields").append(field);
  }
  preview();
}
$("variables").onreset = event => { event.preventDefault(); renderReader(current); };
$("variables").onsubmit = event => { event.preventDefault(); if (usable) $("copy").click(); };
async function read(id) {
  if (!copies.check()) return;
  const ticket = ++epoch;
  try {
    const result = offline ? prompts.find(p => p.id === id) : await api("prompt", { id });
    if (ticket !== epoch) return;
    renderReader(result);
    show("reader");
    history.pushState({ view: "reader" }, "", "/");
  } catch (err) {
    if (ticket !== epoch) return;
    if (err.status === 404) { announce("This prompt is no longer available."); void refresh(); }
    else failed(err);
  }
}
async function verifiedText() {
  if (!copies.check()) throw new Error("Offline copy expired.");
  const item = current, text = $("text").textContent;
  if (offline) return text;
  let latest;
  try { latest = await api("prompt", { id: item.id }); }
  catch (err) {
    failed(err);
    throw new Error(offline ? "Review the saved text and try again." : "Reconnect to check the latest prompt.");
  }
  if (view !== "reader" || item !== current || $("text").textContent !== text) throw new Error("Review the prompt and try again.");
  if (item.version !== latest.version) {
    renderReader(latest, true);
    throw new Error("This prompt changed on your computer. Review it before using it.");
  }
  return text;
}
function copyError(error) {
  $("missing").classList.remove("success");
  if (error.status || error.name === "TimeoutError") return failed(error);
  $("missing").textContent = error.name === "Error" && error.message || "Touch and hold the preview to copy it.";
}
$("copy").onclick = async () => {
  if (!usable || $("copy").disabled) return;
  $("copy").disabled = true;
  let verificationError;
  try {
    // Safari needs the clipboard write inside the tap. Supply the checked text
    // asynchronously, without copying the stale preview while a request runs.
    if (window.ClipboardItem && navigator.clipboard?.write) {
      const value = verifiedText().then(text => new Blob([text], { type: "text/plain" }))
        .catch(err => { verificationError = err; throw err; });
      // A rejected permission request can return before the browser reads the blob.
      await Promise.all([navigator.clipboard.write([new ClipboardItem({ "text/plain": value })]), value]);
    } else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(await verifiedText());
    else throw new Error("Touch and hold the preview to copy it.");
    $("copy").querySelector("span").textContent = "Copied";
    $("missing").textContent = "Copied to clipboard";
    $("missing").classList.add("success");
  } catch (err) { copyError(verificationError || err); }
  finally { $("copy").disabled = !usable; }
};
$("share").onclick = async () => {
  if (!usable) return;
  try { await navigator.share({ text: await verifiedText() }); }
  catch (err) { if (err.name !== "AbortError") copyError(err); }
};

function edit(item) {
  if (!canEdit) return;
  current = item;
  requestId = crypto.randomUUID();
  $("editHeading").textContent = item ? "Edit prompt" : "New prompt";
  $("title").value = item?.title || "";
  $("content").value = item?.content || "";
  $("labelColor").value = item?.color || "";
  $("favorite").checked = !!item?.favorite;
  $("agentNote").textContent = item ? "Saves to your computer with revision history." :
    (agentVisible ? "Regular prompts are visible to your connected MCP agents." : "New prompts are hidden from MCP agents.");
  dirty = false;
  show("compose");
  if (!item) history.pushState({ view: "compose" }, "", "/");
}
$("new").onclick = () => edit(null);
$("edit").onclick = () => edit(current);
$("editor").oninput = () => { dirty = true; requestId = crypto.randomUUID(); };
function navigateBack() {
  if (view === "compose" && current) {
    revision = null;
    show("reader");
  } else show("list");
  void refresh();
  dirty = false;
}
$("back").onclick = $("cancelEdit").onclick = () => history.back();
window.onpopstate = () => {
  if ((!token && !offline) || view === "list") return;
  if (saving || (dirty && !confirm("Discard your unsaved changes?"))) {
    history.pushState({ view }, "", "/");
    return;
  }
  if (view === "compose" && current) history.pushState({ view: "reader" }, "", "/");
  navigateBack();
};
async function save(asCopy) {
  if (saving || !canEdit || !$("editor").reportValidity()) return;
  const title = $("title").value.trim(), content = $("content").value;
  if (!title || !content.trim()) return announce("Enter a name and prompt text.");
  const previous = asCopy ? null : current;
  saving = true;
  const controls = document.querySelectorAll("#editor :is(input,textarea,select), #save, #saveCopy, #cancelEdit, #latest");
  for (const control of controls) control.disabled = true;
  try {
    const item = await api("save", { id: previous?.id ?? null, version: previous?.version, requestId,
      title, content, favorite: $("favorite").checked, color: $("labelColor").value });
    dirty = false;
    if (!previous) {
      resetFilters();
      listTop = 0;
    }
    history.replaceState({ view: "reader" }, "", "/");
    renderReader(item);
    show("reader");
    announce("Saved to your computer.");
    revision = null;
    saving = false;
    await refresh();
  } catch (err) {
    if (err.status === 409 || err.status === 404) {
      $("conflict").hidden = false;
      $("conflict").scrollIntoView({ block: "center" });
    } else if (err.status === 422) announce("Check the prompt length and library size, then try again.");
    else if (err.status === 403) announce("Editing is off. Review iPhone access on your computer.");
    else if (err.status === 401) failed(err);
    else announce("Save not confirmed. Reconnect and tap Save again. Keep this page open.");
  } finally {
    saving = false;
    for (const control of controls) control.disabled = false;
    toolbar();
  }
}
$("editor").onsubmit = event => { event.preventDefault(); void save(false); };
$("saveCopy").onclick = () => save(true);
$("latest").onclick = () => history.back();

async function openCopy(snapshot, probe = true) {
  if (!copies.check()) return;
  const previous = current;
  token = revision = null;
  offline = true;
  retryAfter = 0;
  canEdit = dirty = false;
  if (probe && navigator.onLine) {
    // Give a reachable computer a chance to revoke or narrow the grant
    // before showing any cached prompt. A sleeping Mac must not block startup.
    $("unlockStatus").textContent = "Checking for updates…";
    await reconnect(false, 1800);
    if (!offline || copies.snapshot !== snapshot || document.hidden) return;
  }
  prompts = snapshot.prompts.map(p => ({ ...p, excerpt: p.content.slice(0, 140) }));
  copies.setLive(null);
  $("locked").hidden = $("join").hidden = true;
  $("workspace").hidden = false;
  $("preferences").close();
  $("release").textContent = "Version " + snapshot.release.version;
  $("accessLabel").textContent = "View only";
  $("connection").textContent = "You’re using the copy on this iPhone.";
  $("savedTime").textContent = "Saved " + new Date(snapshot.savedAt).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  filters();
  renderList();
  const item = previous && prompts.find(p => p.id === previous.id);
  if (item) renderReader(item, true);
  show(item ? "reader" : "list");
  if (previous && previous.version !== item?.version)
    announce(item ? "This copy may be older. Review the saved text before copying." : "That prompt isn’t in your saved copy.");
  if (copies.hasDraft) announce("Your live draft is locked in this tab. Reconnect to continue editing.");
}

// Keep the saved view usable while looking for the computer. A network
// failure never expands access. A definitive refusal clears the local copy.
async function reconnect(manual = false, timeout = 5000) {
  if (!offline || resumeTask || !copies.check()) return;
  const task = resumeTask = new AbortController();
  const opening = $("workspace").hidden;
  const timer = setTimeout(() => task.abort(), timeout);
  $("tryLive").disabled = true;
  if (manual) $("tryLive").textContent = "Connecting…";
  try {
    const owner = await connectProfile(null, task.signal);
    if (!owner) throw new Error("No paired profile");
    const data = await request("library", {}, owner, task.signal);
    if (task.signal.aborted || !offline || !copies.check()) return;
    token = owner;
    offline = false;
    await sync(data);
    if (token && !opening && !$("notice").textContent) announce("Reconnected to your computer.");
  } catch (err) {
    if (resumeTask !== task) return;
    if (err.status === 401 || err.status === 403) return endSession("Access ended. Pair again to use this computer.");
    retryAfter = Date.now() + 60_000;
    if (manual) announce("Computer unavailable. You can keep using this copy.");
  } finally {
    clearTimeout(timer);
    if (resumeTask === task) resumeTask = null;
    $("tryLive").disabled = false;
    $("tryLive").textContent = "Reconnect";
  }
}
$("tryLive").onclick = () => reconnect(true);
window.addEventListener("online", () => { if (!document.hidden) void reconnect(); });
window.addEventListener("offline", () => {
  if (token && copies.snapshot && view !== "compose") openCopy(copies.snapshot, false);
});

async function sync(initial) {
  const ticket = epoch;
  try {
    const data = initial || await api("library", { revision });
    if (ticket !== epoch || saving) return;
    const opening = $("workspace").hidden;
    if (!data.unchanged) {
      const editingChanged = canEdit !== data.edit;
      prompts = data.prompts;
      revision = data.revision;
      canEdit = data.edit;
      agentVisible = data.agentVisible;
      copies.setLive(data);
      $("accessLabel").textContent = canEdit ? "Can edit" : "View only";
      $("release").textContent = "Version " + data.release.version;
      $("connection").textContent = $("accessLabel").textContent + " · Turns off " +
        new Date(data.until).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + ".";
      filters();
      renderList();
      if (current && !prompts.some(p => p.id === current.id)) {
        dirty = false;
        show("list");
        announce("Access changed on your computer.");
      } else if (view === "compose" && editingChanged) {
        // Read-only changes preserve an in-progress draft. Removing access to
        // the underlying prompt or ending the session still clears it.
        $("conflict").hidden = true;
        announce(canEdit ? "Editing is available again." :
          "Editing is off. Your draft is still here. Select its text to copy it, or allow editing on your computer.");
      } else if (view === "reader") {
        const latest = await api("prompt", { id: current.id });
        if (ticket !== epoch) return;
        if (current.version !== latest.version) {
          renderReader(latest, true);
          announce("Updated on your computer. Review the new text before copying.");
        }
      }
    }
    $("workspace").hidden = false;
    $("locked").hidden = $("join").hidden = true;
    if (opening && view !== "compose") show(view);
    toolbar();
    if (canEdit && copies.hasDraft && view === "list") {
      const draft = await copies.getDraft();
      if (draft && token && canEdit && (!draft.item || prompts.some(p => p.id === draft.item.id))) {
        if (draft.item) {
          renderReader(draft.item);
          history.pushState({ view: "reader" }, "", "/");
        }
        edit(draft.item);
        requestId = draft.requestId;
        $("title").value = draft.title;
        $("content").value = draft.content;
        $("labelColor").value = draft.color;
        $("favorite").checked = draft.favorite;
        dirty = true;
        announce("Your unsaved draft is back. Review it before saving.");
      }
    }
  } catch (err) { if (ticket === epoch) failed(err); }
}
function refresh() {
  if (!token || saving) return;
  const pending = refreshInFlight;
  if (pending?.ticket === epoch) {
    // A desktop permission change can land after the request was sent.
    // Coalesce overlapping rechecks into one read after that response.
    return pending.next ??= pending.promise.then(() => {
      if (pending.ticket === epoch && !$("workspace").hidden) return refresh();
    });
  }
  const active = refreshInFlight = { ticket: epoch };
  active.promise = sync().finally(() => { if (refreshInFlight === active) refreshInFlight = null; });
  return active.promise;
}
function hide() {
  document.body.classList.add("covered");
  if (copies.snapshot) copies.lock();
  else if ($("protection").open || !$("locked").hidden) copies.cancel();
}
async function resume() {
  if (copies.check()) await refresh();
  if (!document.hidden) document.body.classList.remove("covered");
}
document.addEventListener("visibilitychange", () => document.hidden ? hide() : void resume());
window.addEventListener("pagehide", hide);
window.addEventListener("pageshow", event => { if (event.persisted) void resume(); });
setInterval(() => {
  if (document.hidden || !copies.check() || $("workspace").hidden) return;
  if (offline) { if (navigator.onLine && Date.now() >= retryAfter) void reconnect(); }
  else void refresh();
}, 15_000);
if (!await copies.initialize(pairing)) void connect(pairing);
