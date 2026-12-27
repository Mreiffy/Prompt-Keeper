import { connectProfile, forgetProfile } from "./browser-access.js";
import { promptColors, colorName, colorBadge } from "./prompt-colors.js";
import { itemVariables, inputOptions, itemText } from "./template.js";

const $ = id => document.getElementById(id);
const views = ["list", "reader", "compose"];
const pairing = new URLSearchParams(location.hash.slice(1)).get("pair");
history.replaceState(null, "", "/");
let token, revision, prompts = [], current, values, usable = false, view = "list";
let canEdit, agentVisible, dirty = false, saving = false, busy = false, requestId;
let limit = 60, listTop = 0, epoch = 0, refreshInFlight;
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
$("home").hidden = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
$("share").hidden = !navigator.share;
$("labelColor").add(new Option("No color", ""));
for (const color of promptColors) $("labelColor").add(new Option(colorName(color), color));

function landing(message, retry = false) {
  $("preferences").close();
  $("join").hidden = false;
  $("workspace").hidden = true;
  $("joinNote").textContent = message;
  $("pair").hidden = $("pairHelp").hidden = retry;
  $("reconnect").hidden = !retry;
  $("forget").hidden = !retry || !token;
  $("joinHeading").focus();
}
function clearSession() {
  epoch++;
  token = revision = current = values = null;
  canEdit = usable = false;
  listTop = 0;
  prompts = [];
  view = "list";
  dirty = false;
  $("editor").reset();
  $("query").value = "";
  $("favorites").setAttribute("aria-pressed", "false");
  for (const id of ["results", "name", "text", "meta", "fields", "colors", "notice"]) $(id).replaceChildren();
  $("conflict").hidden = true;
  void forgetProfile().catch(() => {});
}

async function api(path, data = {}) {
  const owner = token;
  const res = await fetch("/api/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Prompt-Keeper-Access": token },
    redirect: "error", cache: "no-store", body: JSON.stringify(data), signal: AbortSignal.timeout(12_000),
  });
  if (owner !== token) throw new Error("Connection changed");
  if (!res.ok) throw Object.assign(new Error(), { status: res.status });
  return res.json();
}
function failed(error) {
  if (!token) return;
  if (error.status === 401) {
    clearSession();
    landing("This connection ended. Get a new pairing code on your computer.");
  } else if (error.status === 404 && view !== "list") {
    revision = null;
    current = null;
    show("list");
    announce("This prompt is no longer available.");
    void refresh();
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
    token = await connectProfile(code);
    if (!token) return landing("Enter the code from Prompt Keeper on your computer.");
    revision = null;
    await refresh();
  } catch (err) {
    if (err instanceof TypeError) landing("Check that both devices are online with Tailscale turned on.", true);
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
$("forget").onclick = () => {
  if (!confirm("Clear this phone’s saved key and any unsaved edits? Turn off iPhone access on your computer too.")) return;
  clearSession();
  landing("Forgot this computer. Choose Replace phone on your computer to pair again.");
};
$("disconnect").onclick = async () => {
  if (!confirm("Disconnect this iPhone and turn off access on your computer?")) return;
  try { await api("disconnect"); }
  catch (err) { return failed(err); }
  clearSession();
  landing("Disconnected. Start a new pairing on your computer to connect again.");
};
$("settings").onclick = () => $("preferences").showModal();
$("done").onclick = () => $("preferences").close();

function toolbar() {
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
  const ticket = ++epoch;
  try {
    const result = await api("prompt", { id });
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
  const item = current, text = $("text").textContent;
  let latest;
  try { latest = await api("prompt", { id: item.id }); }
  catch (err) { failed(err); throw new Error("Reconnect to check the latest prompt."); }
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
  if (!token || view === "list") return;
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

async function sync() {
  const ticket = epoch;
  try {
    const data = await api("library", { revision });
    if (ticket !== epoch || saving) return;
    const opening = $("workspace").hidden;
    if (!data.unchanged) {
      const editingChanged = canEdit !== data.edit;
      prompts = data.prompts;
      revision = data.revision;
      canEdit = data.edit;
      agentVisible = data.agentVisible;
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
    $("join").hidden = true;
    if (opening && view !== "compose") show(view);
    toolbar();
  } catch (err) { if (ticket === epoch) failed(err); }
}
function refresh() {
  if (!token || saving) return;
  if (refreshInFlight?.ticket !== epoch) {
    const active = refreshInFlight = { ticket: epoch };
    active.promise = sync().finally(() => { if (refreshInFlight === active) refreshInFlight = null; });
  }
  return refreshInFlight.promise;
}
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) document.body.classList.add("covered");
  else {
    await refresh();
    if (!document.hidden) document.body.classList.remove("covered");
  }
});
window.addEventListener("pageshow", event => { if (event.persisted) void refresh(); });
setInterval(() => { if (!document.hidden && !$("workspace").hidden) void refresh(); }, 15_000);
void connect(pairing);
