import { setupPhone } from "./phone-settings.js";
import { setupPreferences, setupUpdates, setupPortable } from "./preferences.js";
import { appFetch as fetch, initializeLocalAccess } from "./browser-access.js";
import { commandCollection, extractVariables, isCommand, itemText, itemVariables, inputControl, inputOptions } from "./template.js";
import { setupSharedBanks } from "./shared.js";
import { setupVault } from "./vault.js";
import { cleanColor, colorBadge, colorField, colorName, promptColors, setButtonColor, setupColorPicker } from "./prompt-colors.js";

await initializeLocalAccess();

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const pickColor = setupColorPicker();

const els = {
  useModeBtn: $("#useModeBtn"), editorToolbar: $("#editorToolbar"), useTags: $("#useTags"),
  variableSection: $("#variableSection"), previewStats: $("#previewStats"), libraryTotal: $("#libraryTotal"), listContext: $("#listContext"),
  backToLibraryBtn: $("#backToLibraryBtn"), emptyNewBtn: $("#emptyNewBtn"), collectionOptions: $("#collectionOptions"),
  settingsBtn: $("#settingsBtn"), settingsDialog: $("#settingsDialog"), settingsCloseBtn: $("#settingsCloseBtn"), settingsLibraryCount: $("#settingsLibraryCount"), settingsTools: $("#settingsTools"), toolStatus: $("#toolStatus"), promptMenu: $("#promptMenu"),
  reviewDialog: $("#reviewDialog"), reviewHeading: $("#reviewHeading"), reviewPreview: $("#reviewPreview"), reviewApplyBtn: $("#reviewApplyBtn"), reviewCancelBtn: $("#reviewCancelBtn"),
  confirmDialog: $("#confirmDialog"), confirmHeading: $("#confirmHeading"), confirmMessage: $("#confirmMessage"), confirmCancelBtn: $("#confirmCancelBtn"), confirmAcceptBtn: $("#confirmAcceptBtn"),
  recoveryBanner: $("#recoveryBanner"), recoveryMessage: $("#recoveryMessage"), recoverDraftBtn: $("#recoverDraftBtn"), downloadDraftBtn: $("#downloadDraftBtn"), reloadStoreBtn: $("#reloadStoreBtn"),
  toastMessage: $("#toastMessage"), toastAction: $("#toastAction"),
  addedAt: $("#addedAt"), editedAt: $("#editedAt"), historyPanel: $("#historyPanel"),
  compareDialog: $("#compareDialog"), comparePromptName: $("#comparePromptName"), compareCloseBtn: $("#compareCloseBtn"), compareCancelBtn: $("#compareCancelBtn"), compareRestoreBtn: $("#compareRestoreBtn"),
  compareVersionSelect: $("#compareVersionSelect"), compareUnchanged: $("#compareUnchanged"), compareCurrentDate: $("#compareCurrentDate"), compareSavedDate: $("#compareSavedDate"), compareSummary: $("#compareSummary"), compareFields: $("#compareFields"), compareNotice: $("#compareNotice"),
  useTitle: $("#useTitle"), useMeta: $("#useMeta"), useView: $("#useView"), editView: $("#editView"),
  editToggleBtn: $("#editToggleBtn"), missingInputs: $("#missingInputs"), toolsPanel: $("#toolsPanel"),
  trashNotice: $("#trashNotice"), restorePromptBtn: $("#restorePromptBtn"),
  captureDialog: $("#captureDialog"), captureForm: $("#captureForm"), captureTitle: $("#captureTitle"), captureContent: $("#captureContent"), captureCancelBtn: $("#captureCancelBtn"),
  saveState: $("#saveState"),
  retrySaveBtn: $("#retrySaveBtn"),
  resetFiltersBtn: $("#resetFiltersBtn"),
  activeFilters: $("#activeFilters"),
  focusBtn: $("#focusBtn"),
  searchInput: $("#searchInput"),
  foundryToggleBtn: $("#foundryToggleBtn"),
  newPromptBtn: $("#newPromptBtn"),
  exportBtn: $("#exportBtn"),
  importBtn: $("#importBtn"),
  importFile: $("#importFile"),
  clearTagsBtn: $("#clearTagsBtn"),
  clearCollectionBtn: $("#clearCollectionBtn"),
  packFilterGroup: $("#packFilterGroup"),
  packFilterSummary: $("#packFilterSummary"),
  tagFilterGroup: $("#tagFilterGroup"),
  tagFilterSummary: $("#tagFilterSummary"),
  viewFilters: $("#viewFilters"),
  collectionFilters: $("#collectionFilters"),
  tagFilters: $("#tagFilters"),
  listTitle: $("#listTitle"),
  resultCount: $("#resultCount"),
  sortSelect: $("#sortSelect"),
  promptList: $("#promptList"),
  emptyState: $("#emptyState"),
  suggestionContent: $("#suggestionContent"),
  suggestionCollection: $("#suggestionCollection"),
  suggestionTitle: $("#suggestionTitle"),
  suggestionWhy: $("#suggestionWhy"),
  suggestionTags: $("#suggestionTags"),
  suggestionPrompt: $("#suggestionPrompt"),
  copySuggestionBtn: $("#copySuggestionBtn"),
  addSuggestionBtn: $("#addSuggestionBtn"),
  detailContent: $("#detailContent"),
  titleInput: $("#titleInput"),
  collectionInput: $("#collectionInput"),
  tagInput: $("#tagInput"),
  addTagBtn: $("#addTagBtn"),
  tagEditorList: $("#tagEditorList"),
  tagSuggestions: $("#tagSuggestions"),
  promptBrief: $("#promptBrief"),
  favoriteBtn: $("#favoriteBtn"),
  duplicateBtn: $("#duplicateBtn"),
  deleteBtn: $("#deleteBtn"),
  contentInput: $("#contentInput"),
  builderPanel: $("#builderPanel"),
  builderGoal: $("#builderGoal"),
  builderContext: $("#builderContext"),
  builderConstraints: $("#builderConstraints"),
  builderOutput: $("#builderOutput"),
  builderTone: $("#builderTone"),
  builderVars: $("#builderVars"),
  builderDraftBtn: $("#builderDraftBtn"),
  builderClearBtn: $("#builderClearBtn"),
  improvePromptBtn: $("#improvePromptBtn"),
  optimizerBrief: $("#optimizerBrief"),
  detailsPanel: $("#detailsPanel"),
  detailsSummary: $("#detailsSummary"),
  variableFields: $("#variableFields"),
  clearVarsBtn: $("#clearVarsBtn"),
  notesInput: $("#notesInput"),
  saveVersionBtn: $("#saveVersionBtn"),
  versionCount: $("#versionCount"),
  versionList: $("#versionList"),
  copyPromptBtn: $("#copyPromptBtn"),
  copyCodexBtn: $("#copyCodexBtn"),
  copyClaudeBtn: $("#copyClaudeBtn"),
  renderedPrompt: $("#renderedPrompt"),
  codexModeBtn: $("#codexModeBtn"),
  claudeModeBtn: $("#claudeModeBtn"),
  cwdInput: $("#cwdInput"),
  runBtn: $("#runBtn"),
  commandPreview: $("#commandPreview"),
  runOutput: $("#runOutput"),
  toast: $("#toast"),
};

const state = {
  prompts: [],
  suggestions: [],
  selectedId: "",
  selectedSuggestionId: "",
  search: "",
  selectedTags: new Set(),
  selectedCollection: "",
  selectedColor: null, // null includes all items, "" matches only unlabeled ones.
  mode: "library",
  view: "all",
  sort: "smart",
  editing: false,
  historyAt: new Map(),
  variables: Object.create(null),
  runTool: "codex-exec",
  cwd: "",
  saveTimer: 0,
  saveRevision: 0,
  savedRevision: 0,
  saveInFlight: false,
  loaded: false,
  focusMode: false,
  meta: {},
  agentAccess: null,
  serverRevision: "",
  basePrompts: [],
  recoveryDraft: null,
  saveBlocked: false,
  running: false,
  pendingReview: null,
  listLimit: 60,
  runResults: new Map(),
  rebaseAttempts: 0,
  draftAvailable: false,
  historyLimit: 10,
  historyPromptId: "",
  comparison: null,
  editSessions: new Map(),
  launcherId: "",
  launcherIndex: 0,
  launcherValues: Object.create(null),
  launcherBusy: false,
  backupReview: null,
  backupRevision: "",
  backupBusy: false,
};

const DRAFT_KEY = `promptKeeper.draft.${crypto.randomUUID()}`;
const LAUNCHER_MODE = new URLSearchParams(location.search).get("launcher") === "1";
const INSERT_MODE = LAUNCHER_MODE && new URLSearchParams(location.search).has("insert");
if (LAUNCHER_MODE) {
  document.body.classList.add("launcher-mode");
  $("#launcherDialog").append($("#appFooter"));
}

function setWorkspaceMeta(meta) {
  state.meta = meta || {};
  const release = state.meta.release;
  if (!release?.version) return;
  const version = `Version ${release.version}`;
  const details = `${version} (build ${release.build})`;
  $("#appVersion").textContent = version;
  $("#appVersion").title = details;
  $("#installedVersion").textContent = details;
}

function icon(name, className = "") {
  return `<i data-lucide="${name}"${className ? ` class="${className}"` : ""}></i>`;
}

function hydrateIcons() {
  if (!window.lucide) return;
  // Only process new placeholders. Existing SVGs also carry data-lucide.
  const placeholders = document.querySelectorAll("i[data-lucide]");
  if (!placeholders.length) return;
  for (const node of placeholders) node.dataset.pendingIcon = node.dataset.lucide;
  window.lucide.createIcons({ nameAttr: "data-pending-icon" });
  for (const node of document.querySelectorAll("[data-pending-icon]")) delete node.dataset.pendingIcon;
}

function showToast(message, action = null, actionLabel = "Undo") {
  els.toastMessage.textContent = message;
  els.toastAction.hidden = !action;
  if (action) els.toastAction.textContent = actionLabel;
  els.toastAction.onclick = action ? () => { action(); els.toast.hidden = true; } : null;
  els.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    els.toast.hidden = true;
  }, action ? 8000 : 3500);
}

function setSaveState(text) {
  els.saveState.textContent = text;
  els.saveState.dataset.state = /not saved|conflict|failed|offline/i.test(text) ? "error" : /saving|loading/i.test(text) ? "pending" : "saved";
}

let pendingConfirmation;
function confirmAction(title, message, label = "Continue") {
  if (pendingConfirmation) return Promise.resolve(false);
  return new Promise(resolve => {
    pendingConfirmation = resolve;
    els.confirmHeading.textContent = title;
    els.confirmMessage.textContent = message;
    els.confirmAcceptBtn.textContent = label;
    els.confirmDialog.showModal();
    els.confirmCancelBtn.focus();
  });
}

function finishConfirmation(accepted) {
  const resolve = pendingConfirmation;
  if (!resolve) return;
  pendingConfirmation = undefined;
  els.confirmDialog.close();
  resolve(accepted);
}

function showMobileDetail() {
  document.body.classList.add("mobile-detail");
  $(".detail-panel").scrollTop = 0;
  if (matchMedia("(max-width: 760px)").matches) {
    (state.mode === "foundry" ? els.suggestionTitle : els.useTitle).focus({ preventScroll: true });
  }
}

function openLibraryItem(id) {
  if (!state.prompts.some(p => p.id === id && !p.deletedAt)) return false;
  state.mode = "library";
  state.selectedId = id;
  state.editing = false;
  state.variables = Object.create(null);
  localStorage.setItem("promptKeeper.mode", "library");
  localStorage.setItem("promptKeeper.selectedId", id);
  resetFilters();
  showMobileDetail();
  return true;
}

function showRecovery(message, draft = null) {
  els.recoveryBanner.hidden = false;
  els.recoveryMessage.textContent = message;
  els.recoverDraftBtn.hidden = !draft;
  state.recoveryDraft = draft;
}

function promptsById(prompts) {
  return new Map(prompts.map(prompt => [prompt.id, prompt]));
}

// Edits replace prompt objects. Unchanged prompts and immutable history can share the saved snapshot.
function changedPrompts() {
  const base = promptsById(state.basePrompts);
  return state.prompts.filter(prompt => prompt !== base.get(prompt.id)).map(prompt => ({
    prompt, previous: base.get(prompt.id),
  }));
}

function persistDraft() {
  try {
    const prompts = [], basePrompts = [];
    for (const { prompt, previous } of changedPrompts()) {
      if (!previous) { prompts.push(prompt); continue; }
      const saved = new Set(previous.versions.map(version => version.id));
      prompts.push({ ...prompt, versions: prompt.versions.map(version => saved.has(version.id) ? { id: version.id } : version) });
      basePrompts.push({ ...previous, versions: previous.versions.map(version => ({ id: version.id })) });
    }
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ prompts, basePrompts, revision: state.serverRevision, selectedId: state.selectedId, savedAt: Date.now() }));
    state.draftAvailable = true;
  } catch {
    state.draftAvailable = false;
    showRecovery("Device recovery storage is full. Keep this window open until your changes are saved.");
  }
}

// Color and copy counts can change independently of a text edit in another window.
// Two different color choices still need a user decision.
function mergeMetadata(base, local, remote) {
  if (!base || !local || !remote) return null;
  if (local.color !== base.color && remote.color !== base.color && local.color !== remote.color) return null;
  const withoutMetadata = ({ useCount, lastUsedAt, color, ...fields }) => JSON.stringify(fields);
  const original = withoutMetadata(base);
  const chosen = withoutMetadata(local) === original ? remote : withoutMetadata(remote) === original ? local : null;
  if (!chosen) return null;
  return { ...chosen, color: local.color !== base.color ? local.color : remote.color,
    useCount: remote.useCount + Math.max(0, local.useCount - base.useCount),
    lastUsedAt: local.lastUsedAt > remote.lastUsedAt ? local.lastUsedAt : remote.lastUsedAt };
}

// Three-way merging keeps independent tab edits; conflicting prompt edits need a decision.
function mergePrompts(base, local, remote) {
  const before = promptsById(base), ours = promptsById(local), theirs = promptsById(remote);
  const prompts = [], conflicts = [];
  for (const id of new Set([...ours.keys(), ...theirs.keys()])) {
    const b = before.get(id), l = ours.get(id), r = theirs.get(id);
    const same = (a, c) => a === c || JSON.stringify(a) === JSON.stringify(c);
    if (same(l, b)) { if (r) prompts.push(r); }
    else if (same(r, b)) { if (l) prompts.push(l); }
    else {
      const merged = mergeMetadata(b, l, r);
      if (merged) prompts.push(merged);
      else if (same(l, r)) { if (l) prompts.push(l); }
      else { if (r) prompts.push(r); if (l) conflicts.push(l); }
    }
  }
  // A stale window can assign a shortcut claimed by another prompt. Retain
  // the saved owner and all other edits, then offer to rename the new alias.
  const reserved = new Set(remote.map(p => p.shortcut).filter(Boolean));
  const collisions = [];
  for (const [index, p] of prompts.entries()) {
    const prior = theirs.get(p.id)?.shortcut;
    if (!p.shortcut || p.shortcut === prior) continue;
    if (reserved.has(p.shortcut)) {
      collisions.push(p);
      prompts[index] = { ...p, shortcut: prior || "" };
    } else reserved.add(p.shortcut);
  }
  return { prompts, conflicts, collisions };
}

function explainCollisions(collisions) {
  if (!collisions.length) return;
  const { id, shortcut } = collisions[0];
  const message = collisions.length === 1 ? `${shortcut} is taken. Choose another shortcut.` : "Some shortcuts are taken. Choose other names in Edit.";
  showToast(message, () => {
    if (!openLibraryItem(id)) return;
    setEditing(true);
    $("#detailsPanel").open = true;
    $("#shortcutInput").focus();
    $("#shortcutInput").select();
  }, "Edit shortcut");
}

function restoreVersions(prompts, canonical) {
  return prompts.map(prompt => {
    const versions = new Map((canonical.get(prompt.id)?.versions || []).map(version => [version.id, version]));
    return { ...prompt, versions: (prompt.versions || []).map(version => versions.get(version.id) || version) };
  });
}

function requestHeaders(extra = {}) {
  return { "Content-Type": "application/json", "X-Prompt-Keeper-Token": state.meta.sessionToken || "", ...extra };
}

function uid() {
  return `prompt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function nowIso() {
  return new Date().toISOString();
}

const timestampFormat = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short",
});
function fullTimestamp(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "Not recorded";
  return timestampFormat.format(date);
}

function collectionColor(name) {
  return [...cleanCollection(name).toLowerCase()].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 4;
}

function renderAuditDates(prompt) {
  for (const [element, value] of [[els.addedAt, prompt.createdAt], [els.editedAt, prompt.updatedAt]]) {
    element.textContent = fullTimestamp(value);
    element.dateTime = value || "";
    element.title = value || "Not recorded";
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function cleanString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function cleanTag(value) {
  return String(value).trim().replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase().slice(0, 40);
}

function cleanTags(value) {
  const raw = Array.isArray(value) ? value.flatMap((tag) => String(tag).split(",")) : String(value).split(",");
  return raw
    .map(cleanTag)
    .filter(Boolean)
    .filter((tag, index, tags) => tags.indexOf(tag) === index).slice(0, 50);
}

function cleanCollection(value) {
  const collection = cleanString(value).trim().slice(0, 80);
  return collection || "General";
}

function cleanVariableNames(value) {
  return String(value)
    .split(/[, ]+/)
    .map((name) => name.trim().replace(/[^a-zA-Z0-9_.-]/g, ""))
    .filter(Boolean)
    .filter((name, index, names) => names.indexOf(name) === index);
}

function selectedPrompt() {
  return state.prompts.find((prompt) => prompt.id === state.selectedId) || null;
}

function selectedSuggestion() {
  return state.suggestions.find((suggestion) => suggestion.id === state.selectedSuggestionId) || null;
}

function sortedPrompts(prompts) {
  const sorted = [...prompts];
  sorted.sort((a, b) => {
    if (state.view === "trash") return String(b.deletedAt).localeCompare(String(a.deletedAt));
    if (state.view === "recent") return String(b.lastUsedAt || "").localeCompare(String(a.lastUsedAt || ""));
    if (state.sort === "smart") return Number(b.favorite) - Number(a.favorite) || String(b.lastUsedAt || "").localeCompare(String(a.lastUsedAt || "")) || String(b.updatedAt).localeCompare(String(a.updatedAt));
    if (state.sort === "title") return a.title.localeCompare(b.title);
    if (state.sort === "used") return (b.useCount || 0) - (a.useCount || 0);
    if (state.sort === "created") return String(b.createdAt).localeCompare(String(a.createdAt));
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
  return sorted;
}

const searchIndex = new WeakMap();
function matchesTerms(prompt, terms, includeNotes = false) {
  if (!terms.length) return true;
  let entry = searchIndex.get(prompt);
  if (!entry) {
    entry = {
      text: [prompt.title, prompt.collection, prompt.content, ...prompt.tags, prompt.shortcut].join("\n").toLowerCase(),
      notes: (prompt.notes || "").toLowerCase(),
    };
    searchIndex.set(prompt, entry);
  }
  return terms.every(term => entry.text.includes(term) || (includeNotes && entry.notes.includes(term)));
}

function filterPrompts(colorCounts) {
  const terms = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return sortedPrompts(
    state.prompts.filter((prompt) => {
      if (Boolean(prompt.deletedAt) !== (state.view === "trash")) return false;
      if (state.view === "favorites" && !prompt.favorite) return false;
      if (state.view === "recent" && !prompt.lastUsedAt) return false;
      if (state.view === "commands" && !isCommand(prompt)) return false;
      if (state.selectedCollection && cleanCollection(prompt.collection) !== state.selectedCollection) return false;
      if (state.selectedTags.size) {
        for (const tag of state.selectedTags) {
          if (!prompt.tags.includes(tag)) return false;
        }
      }
      if (!matchesTerms(prompt, terms, true)) return false;
      const color = cleanColor(prompt.color);
      if (colorCounts) colorCounts.set(color, (colorCounts.get(color) || 0) + 1);
      return state.selectedColor === null || state.selectedColor === color;
    }),
  );
}

function tagCounts() {
  const counts = new Map();
  const items = state.mode === "foundry" ? state.suggestions : state.prompts.filter((p) => Boolean(p.deletedAt) === (state.view === "trash"));
  for (const item of items) {
    for (const tag of item.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function collectionCounts() {
  const counts = new Map();
  const items = state.mode === "foundry" ? state.suggestions : state.prompts.filter((p) => Boolean(p.deletedAt) === (state.view === "trash"));
  for (const item of items) {
    const collection = cleanCollection(item.collection);
    counts.set(collection, (counts.get(collection) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function suggestionCorpus(suggestion) {
  return [suggestion.title, suggestion.collection, suggestion.why, suggestion.content, suggestion.tags.join(" ")]
    .join("\n")
    .toLowerCase();
}

function tokenize(value) {
  return String(value)
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
}

function suggestionScore(suggestion, queryTokens, contextTokens) {
  const corpus = suggestionCorpus(suggestion);
  const tagSet = new Set(suggestion.tags || []);
  let score = 0;

  for (const token of queryTokens) {
    if (suggestion.title.toLowerCase().includes(token)) score += 9;
    if (tagSet.has(token)) score += 7;
    if (corpus.includes(token)) score += 2;
  }

  if (!queryTokens.length) {
    for (const token of contextTokens) {
      if (tagSet.has(token)) score += 6;
      else if (corpus.includes(token)) score += 1;
    }
  }

  return score;
}

function filterSuggestions() {
  const queryTokens = tokenize(state.search);
  const prompt = selectedPrompt();
  const contextTokens = prompt
    ? [...(prompt.tags || []), ...tokenize(prompt.title), ...tokenize(prompt.content).slice(0, 12)]
    : [];

  const filtered = state.suggestions.filter((suggestion) => {
    if (state.selectedCollection && cleanCollection(suggestion.collection) !== state.selectedCollection) return false;
    if (state.selectedTags.size) {
      for (const tag of state.selectedTags) {
        if (!suggestion.tags.includes(tag)) return false;
      }
    }
    if (!queryTokens.length) return true;
    const corpus = suggestionCorpus(suggestion);
    return queryTokens.every((token) => corpus.includes(token));
  });

  return filtered
    .map((suggestion, index) => ({
      suggestion,
      index,
      score: suggestionScore(suggestion, queryTokens, contextTokens),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ suggestion }) => suggestion);
}

function relativeDate(value) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "Now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString();
}

function renderedPrompt() {
  return itemText(selectedPrompt(), state.variables);
}
function missingVariables() {
  return itemVariables(selectedPrompt()).filter((name) => !state.variables[name]?.trim());
}
function countLabel(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
function wordCountLabel(text) {
  return countLabel(text.trim().split(/\s+/).filter(Boolean).length, "word");
}
function refreshUsePreview() {
  const prompt = selectedPrompt();
  const empty = !prompt?.content.trim();
  const missing = missingVariables();
  const hint = empty ? `Add ${isCommand(prompt) ? "command" : "prompt"} text in Edit` : missing.length ? `${countLabel(missing.length, "input")} to fill` : "Ready to use";
  els.missingInputs.innerHTML = `${icon(empty || missing.length ? "circle-dashed" : "check-circle-2")}<span>${hint}</span>`;
  els.missingInputs.classList.toggle("needs-input", empty || Boolean(missing.length));
  els.copyPromptBtn.disabled = empty || Boolean(missing.length);
  $("#useInChat").disabled = empty;
  els.copyPromptBtn.classList.remove("copied");
  els.copyPromptBtn.innerHTML = `${icon("copy")}<span>${isCommand(selectedPrompt()) ? "Copy command" : "Copy prompt"}</span>`;
  const text = renderedPrompt();
  els.renderedPrompt.textContent = text;
  els.commandPreview.textContent = heredocCommand(state.runTool);
  els.previewStats.hidden = isCommand(selectedPrompt());
  els.previewStats.textContent = wordCountLabel(text);
  hydrateIcons();
}
function readyToUse() {
  if (!selectedPrompt()?.content.trim() || selectedPrompt().deletedAt) return false;
  const [missing] = missingVariables();
  if (!missing) return true;
  showMobileDetail();
  setEditing(false);
  document.getElementById("var-" + missing)?.focus();
  showToast("Fill in the missing inputs first.");
  return false;
}
function setEditing(editing) {
  if (editing && !state.editing) state.historyAt.delete(state.selectedId);
  state.editing = editing;
  if (!editing && state.focusMode) setFocusMode(false);
  renderDetail();
  hydrateIcons();
}

function shellSingleQuote(value) {
  return `'${String(value).replaceAll("'", "'\"'\"'")}'`;
}

function heredocMarker(prompt) {
  const lines = new Set(String(prompt).split(/\r?\n/));
  const markers = ["PROMPT", "PROMPT_KEEPER", "PK_PROMPT", `PK_${Date.now()}`];
  return markers.find((marker) => !lines.has(marker)) || `PK_${Math.random().toString(16).slice(2)}`;
}

function heredocCommand(tool) {
  const prompt = renderedPrompt().replace(/\n*$/, "");
  const cwd = state.cwd || state.meta.defaultCwd || ".";
  const cd = `cd ${shellSingleQuote(cwd)}`;
  const command = tool === "claude-print" ? "claude --print" : "codex exec --skip-git-repo-check -";
  if (state.meta.platform === "win32") {
    const quote = text => "'" + text.replace(/['\u2018-\u201b]/g, "$&$&") + "'";
    return `& {\n  Set-Location -LiteralPath ${quote(cwd)} -ErrorAction Stop\n  $OutputEncoding = [Text.UTF8Encoding]::new($false)\n  ${quote(prompt)} | ${command}\n}`;
  }
  const marker = heredocMarker(prompt);
  return `${cd} && cat <<'${marker}' | ${command}\n${prompt}\n${marker}`;
}

function updatePrompt(id, patch) {
  const index = state.prompts.findIndex((prompt) => prompt.id === id);
  if (index < 0) return;
  const current = state.prompts[index];
  const normalizedPatch = { ...patch };
  if (Object.hasOwn(patch, "collection")) {
    normalizedPatch.collection = cleanCollection(patch.collection);
    if (isCommand(current)) normalizedPatch.kind = "command";
  }
  if (Object.hasOwn(patch, "tags")) normalizedPatch.tags = cleanTags(patch.tags);
  const edited = ["title", "content", "notes", "collection", "tags"].some((key) => Object.hasOwn(normalizedPatch, key) && JSON.stringify(normalizedPatch[key]) !== JSON.stringify(current[key]));
  if (edited) {
    let session = state.editSessions.get(id);
    if (!session || Date.now() - session.lastEdit > 5 * 60000) session = { id: crypto.randomUUID() };
    session.lastEdit = Date.now();
    state.editSessions.set(id, session);
    normalizedPatch.editSessionId = session.id;
  }
  if (edited && !Object.hasOwn(patch, "versions") && Date.now() - (state.historyAt.get(id) || 0) > 60000) {
    const previous = { ...promptSnapshot(current, "Before editing"), sessionId: normalizedPatch.editSessionId };
    const versions = current.versions || [];
    if (!sameVersion(previous, versions[0])) normalizedPatch.versions = [previous, ...versions];
    state.historyAt.set(id, Date.now());
  }
  state.prompts[index] = {
    ...current,
    ...normalizedPatch,
    createdAt: current.createdAt,
    updatedAt: edited ? nowIso() : current.updatedAt,
  };
  if (id === state.selectedId) {
    if (state.prompts[index].versions !== current.versions) renderVersions(state.prompts[index]);
    renderAuditDates(state.prompts[index]);
  }
}

function promptSnapshot(prompt, label = "Saved version") {
  return {
    id: `version-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    label,
    createdAt: nowIso(),
    updatedAt: prompt.updatedAt || "",
    title: prompt.title,
    content: prompt.content,
    collection: cleanCollection(prompt.collection),
    tags: [...(prompt.tags || [])],
    notes: cleanString(prompt.notes),
  };
}

function sameVersion(a, b) {
  if (!a || !b) return false;
  return (
    a.title === b.title &&
    a.content === b.content &&
    cleanCollection(a.collection) === cleanCollection(b.collection) &&
    cleanString(a.notes) === cleanString(b.notes) &&
    JSON.stringify(a.tags || []) === JSON.stringify(b.tags || [])
  );
}

function savePromptVersion(label = "Saved version", { quiet = false } = {}) {
  const prompt = selectedPrompt();
  if (!prompt) return false;
  const current = promptSnapshot(prompt, label);
  const versions = Array.isArray(prompt.versions) ? prompt.versions : [];
  if (sameVersion(current, versions[0])) {
    if (!quiet) showToast("Current version already saved");
    return false;
  }
  updatePrompt(prompt.id, { versions: [current, ...versions] });
  renderDetail();
  hydrateIcons();
  scheduleSave();
  if (!quiet) showToast("Version saved");
  return true;
}

function restorePromptVersion(versionId) {
  const prompt = selectedPrompt();
  if (!prompt || prompt.deletedAt) return;
  const version = (prompt.versions || []).find((item) => item.id === versionId);
  if (!version || sameVersion(prompt, version)) return;
  savePromptVersion("Before restore", { quiet: true });
  updatePrompt(prompt.id, {
    title: version.title,
    content: version.content,
    collection: version.collection,
    tags: [...(version.tags || [])],
    notes: version.notes || "",
  });
  state.variables = Object.create(null);
  render();
  scheduleSave();
  showToast("Version restored");
}

function revisionFields(prompt) {
  return [
    ["title", "Name", cleanString(prompt.title)],
    ["content", "Prompt", cleanString(prompt.content)],
    ["collection", "Collection", cleanCollection(prompt.collection)],
    ["tags", "Tags", (prompt.tags || []).join("\n")],
    ["notes", "Library notes", cleanString(prompt.notes)],
  ];
}

function highlightedDifference(parts, side) {
  return parts.filter(part => side === "current" ? !part.added : !part.removed).map(part => {
    const text = escapeHtml(part.value);
    if (!part.added && !part.removed) return text;
    const tag = part.removed ? "del" : "ins";
    const value = /^\s+$/.test(part.value)
      ? `<span class="diff-whitespace" title="Changed whitespace">${text.replaceAll(" ", "&#183;").replaceAll("\t", "&#8677;\t").replaceAll("\r", "&#9229;").replaceAll("\n", "&#8629;\n")}</span>`
      : text;
    return `<${tag}>${value}</${tag}>`;
  }).join("");
}

function renderComparison() {
  const comparison = state.comparison;
  const prompt = state.prompts.find(item => item.id === comparison?.promptId);
  const version = prompt?.versions?.find(item => item.id === comparison.versionId);
  if (!prompt || !version) { els.compareDialog.close(); return; }
  comparison.current = promptSnapshot(prompt);
  comparison.target = { ...version, tags: [...(version.tags || [])] };
  const current = revisionFields(prompt), target = revisionFields(version);
  const changes = current.filter((field, index) => field[2] !== target[index][2]);
  els.comparePromptName.textContent = prompt.title;
  els.compareCurrentDate.textContent = `Last edited ${fullTimestamp(prompt.updatedAt)}`;
  els.compareSavedDate.textContent = `Saved ${fullTimestamp(version.createdAt)}`;
  els.compareSummary.textContent = changes.length ? `${changes.length} of ${current.length} fields changed` : "No differences. This revision matches your current prompt.";
  els.compareRestoreBtn.disabled = !changes.length || Boolean(prompt.deletedAt);
  els.compareRestoreBtn.title = prompt.deletedAt ? "Restore this prompt from Trash first" : !changes.length ? "This revision is already current" : "";
  els.compareFields.innerHTML = current.map(([key, label, before], index) => {
    const after = target[index][2], changed = before !== after;
    if (!changed && !els.compareUnchanged.checked) return "";
    // Bound diff cost; a full replacement still shows every character without truncation.
    const parts = changed ? window.Diff.diffWordsWithSpace(before, after, { timeout: 60, maxEditLength: 5000 })
      || [{ value: before, removed: true }, { value: after, added: true }] : [{ value: before }];
    const cell = side => `<pre class="diff-text" aria-label="${escapeHtml(label)}: ${side === "current" ? "current" : "after restore"}">${(side === "current" ? before : after) ? highlightedDifference(parts, side) : '<span class="diff-empty">Empty</span>'}</pre>`;
    return `<section class="compare-field" data-diff-field="${key}"><h3>${label}<span>${changed ? "Changed" : "Unchanged"}</span></h3><div class="compare-pair"><div><span class="compare-mobile-label">Current</span>${cell("current")}</div><div><span class="compare-mobile-label">After restore</span>${cell("saved")}</div></div></section>`;
  }).join("");
  els.compareFields.hidden = !changes.length && !els.compareUnchanged.checked;
  els.compareFields.scrollTop = 0;
}

function openRevisionComparison(versionId) {
  const prompt = selectedPrompt();
  if (!prompt?.versions?.some(version => version.id === versionId)) return;
  state.comparison = { promptId: prompt.id, versionId };
  els.compareVersionSelect.innerHTML = prompt.versions.map(version => `<option value="${escapeHtml(version.id)}">${escapeHtml(version.label || "Saved revision")} / ${escapeHtml(fullTimestamp(version.createdAt))}</option>`).join("");
  els.compareVersionSelect.value = versionId;
  els.compareUnchanged.checked = false;
  els.compareNotice.hidden = true;
  renderComparison();
  els.compareDialog.showModal();
  els.compareCancelBtn.focus();
}

function restoreComparedRevision() {
  const comparison = state.comparison;
  const prompt = selectedPrompt();
  const version = prompt?.versions?.find(item => item.id === comparison?.versionId);
  if (!comparison || prompt?.id !== comparison.promptId || !version || prompt.deletedAt) {
    els.compareDialog.close();
    showToast("This revision is no longer available to restore");
    return;
  }
  if (!sameVersion(prompt, comparison.current) || !sameVersion(version, comparison.target)) {
    renderComparison();
    els.compareNotice.textContent = "This prompt changed while you were comparing. Review the updated differences before restoring.";
    els.compareNotice.hidden = false;
    return;
  }
  els.compareDialog.close();
  restorePromptVersion(version.id);
}

function markPromptUsed(id) {
  const prompt = state.prompts.find((item) => item.id === id);
  if (!prompt) return;
  updatePrompt(id, {
    lastUsedAt: nowIso(),
    useCount: (prompt.useCount || 0) + 1,
  });
  if (!LAUNCHER_MODE) { renderFilters(); renderList(); hydrateIcons(); }
  scheduleSave();
}

function nativeMessage(body) { window.webkit?.messageHandlers?.promptKeeper?.postMessage(body); }

function launcherMatches() {
  const query = $("#launcherSearch").value.trim().toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean);
  return sortedPrompts(state.prompts.filter(prompt => !prompt.deletedAt && matchesTerms(prompt, terms)))
    .map((prompt, index) => ({ prompt, score: query && prompt.shortcut === query ? 4 : query && prompt.title.toLowerCase().startsWith(query) ? 3 : query && prompt.title.toLowerCase().includes(query) ? 2 : prompt.pinned ? 1 : 0, index }))
    .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 30).map(item => item.prompt);
}

function renderLauncherResults() {
  const matches = launcherMatches();
  const query = $("#launcherSearch").value.trim().toLowerCase();
  const ambiguous = query.startsWith("/") && matches.filter(p => p.shortcut === query).length > 1;
  state.launcherIndex = Math.max(0, Math.min(state.launcherIndex, matches.length - 1));
  $("#launcherStatus").textContent = matches.length ? `${matches.length} prompt${matches.length === 1 ? "" : "s"}${matches.length === 30 ? " shown" : ""}` : "No matching prompts";
  if (ambiguous) {
    state.launcherIndex = -1;
    $("#launcherStatus").textContent = "Shortcut in use by multiple items. Choose one or rename it in Edit.";
  }
  $("#launcherResults").innerHTML = matches.map((prompt, index) => `<div id="launcher-result-${index}" role="option" aria-selected="${index === state.launcherIndex}" data-launcher-id="${escapeHtml(prompt.id)}"><span class="launcher-result-icon">${icon(prompt.pinned ? "pin" : prompt.favorite ? "star" : "file-text")}</span><div><strong>${escapeHtml(prompt.title)}</strong><p>${prompt.shortcut ? escapeHtml(prompt.shortcut) + " · " : ""}${escapeHtml(prompt.collection)}${prompt.tags.length ? ` · ${escapeHtml(prompt.tags.join(", "))}` : ""}</p></div>${colorBadge(prompt.color)}${icon("chevron-right")}</div>`).join("");
  $("#launcherSearch").setAttribute("aria-expanded", String(Boolean(matches.length)));
  if (matches.length && state.launcherIndex >= 0) $("#launcherSearch").setAttribute("aria-activedescendant", `launcher-result-${state.launcherIndex}`);
  else $("#launcherSearch").removeAttribute("aria-activedescendant");
  hydrateIcons();
}

async function libraryChanges(revision) {
  const response = await fetch("/api/state", { headers: { "If-None-Match": revision } });
  if (response.status === 304) return null;
  if (!response.ok) throw new Error("Refresh failed");
  return response.json();
}

function acceptLibrary(payload) {
  state.prompts = payload.store.prompts;
  state.basePrompts = state.prompts.slice();
  state.serverRevision = payload.revision;
  setWorkspaceMeta(payload.meta);
}

function idleLibrary() {
  return state.loaded && !LAUNCHER_MODE && !state.editing && !state.running && !$("dialog[open]");
}

let refreshSequence = 0;
async function refreshLibrary(view) {
  const launcher = view === "launcher";
  if ((launcher && state.launcherId) || state.launcherBusy || state.saveInFlight || state.saveRevision !== state.savedRevision) return false;
  const sequence = ++refreshSequence;
  const revision = state.serverRevision;
  const edits = state.saveRevision;
  try {
    const payload = await libraryChanges(revision);
    // A slow refresh must never replace a newer save or an active edit.
    if (sequence !== refreshSequence || revision !== state.serverRevision || edits !== state.saveRevision ||
        (view === "idle" && !idleLibrary()) || (launcher && (state.launcherId || !$("#launcherDialog").open))) return false;
    if (payload) {
      acceptLibrary(payload);
      if (view !== "handoff" && !LAUNCHER_MODE) render();
      if (launcher) renderLauncherResults();
    }
    return true;
  } catch {
    if (sequence === refreshSequence) $("#launcherStatus").textContent = "Could not refresh. Showing the last loaded library.";
    return false;
  }
}

// Revalidate at the point of use as focus events alone miss side-by-side
// windows. A changed preview needs a second, deliberate click.
async function checkCurrent(prompt, launcher = false) {
  const revision = state.serverRevision;
  const base = state.basePrompts.find(p => p.id === prompt.id);
  const dialog = $("dialog[open]");
  const warn = message => {
    if (launcher) $("#launcherMissing").textContent = message;
    else if ($("#chatDialog").open) $("#chatHandoffStatus").textContent = message;
    else showToast(message);
    return false;
  };
  let payload;
  try { payload = await libraryChanges(revision); }
  catch { return warn("Couldn't check the latest version. Reconnect and try again."); }
  if ($("dialog[open]") !== dialog || (launcher ? state.launcherId : state.selectedId) !== prompt.id) return false;
  const sameText = (a, b) => a === b || (a && b && !a.deletedAt && !b.deletedAt &&
    a.content === b.content && a.title === b.title && isCommand(a) === isCommand(b));
  if (state.serverRevision !== revision) payload = null; // A newer refresh or save won the race.
  const latest = (payload?.store.prompts ?? state.basePrompts).find(p => p.id === prompt.id);
  const clean = !state.saveInFlight && state.savedRevision === state.saveRevision && !state.editing;
  if (payload && clean) {
    acceptLibrary(payload);
    if (!LAUNCHER_MODE) render();
  }
  const current = state.prompts.find(p => p.id === prompt.id);
  if (!launcher && state.selectedId !== prompt.id) return warn("This item is no longer in view. Review the current selection.");
  if (sameText(prompt, current) && (sameText(base, latest) || sameText(prompt, latest))) return true;
  if (!clean) return warn("This item changed in another window. Finish saving and review it first.");
  if (launcher) {
    if (!current || current.deletedAt) {
      $("#launcherBackBtn").click();
      $("#launcherStatus").textContent = "This item is no longer available.";
      return false;
    }
    selectLauncherPrompt(current.id, state.launcherValues);
  }
  return warn("This item changed in another window. Review it and try again.");
}

function openLauncher({ refresh = true } = {}) {
  if (!state.loaded || $("dialog[open]")) return;
  state.launcherId = ""; state.launcherIndex = 0;
  $("#launcherSearchView").hidden = false; $("#launcherPromptView").hidden = true;
  $("#launcherSearch").value = "";
  renderLauncherResults();
  $("#launcherDialog").showModal();
  $("#launcherSearch").focus();
  if (refresh) void refreshLibrary("launcher");
}

function closeLauncher() {
  if (!$("#launcherInsertBtn").hidden) document.dispatchEvent(new Event("promptKeeperPickerClose"));
  else if (LAUNCHER_MODE && window.webkit?.messageHandlers?.promptKeeper) nativeMessage({ type: "dismiss" });
  else if (LAUNCHER_MODE) { location.href = "/"; }
  else $("#launcherDialog").close();
}

function launcherText(prompt) {
  return itemText(prompt, state.launcherValues, true);
}

function updateLauncherPreview() {
  const prompt = state.prompts.find(item => item.id === state.launcherId);
  if (!prompt) return;
  $("#launcherCopyBtn span").textContent = isCommand(prompt) ? "Copy command" : "Copy prompt";
  $("#launcherPreview").classList.toggle("terminal-text", isCommand(prompt));
  $("#launcherPreview").textContent = launcherText(prompt);
  const missing = itemVariables(prompt).filter(key => !state.launcherValues[key]?.trim());
  $("#launcherMissing").textContent = missing.length ? `${countLabel(missing.length, "input")} to fill` : "Ready to copy";
  $("#launcherCopyBtn").disabled = Boolean(missing.length) || !prompt.content.trim() || state.launcherBusy;
  $("#launcherInsertBtn").disabled = $("#launcherCopyBtn").disabled;
  if (!prompt.content.trim()) $("#launcherMissing").textContent = "Open this item in the library to add text.";
  else if (!missing.length && INSERT_MODE) $("#launcherMissing").textContent = $("#launcherInsertBtn").hidden ? "Connecting to chat…" : "Ready to insert";
}

function selectLauncherPrompt(id, values = Object.create(null)) {
  const prompt = state.prompts.find(item => item.id === id && !item.deletedAt);
  if (!prompt) return;
  state.launcherId = id; state.launcherValues = values;
  $("#launcherSearchView").hidden = true; $("#launcherPromptView").hidden = false;
  $("#launcherPromptTitle").textContent = prompt.title;
  renderAgentVisibility();
  const options = inputOptions(prompt);
  $("#launcherVariables").innerHTML = itemVariables(prompt).map(key => `<label class="variable-field"><span>${escapeHtml(key.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase()))}</span>${inputControl(`data-launcher-var="${escapeHtml(key)}"`, key, state.launcherValues, options, escapeHtml)}</label>`).join("");
  updateLauncherPreview();
  ($("#launcherVariables [data-launcher-var]") || (!$("#launcherInsertBtn").hidden ? $("#launcherInsertBtn") : $("#launcherCopyBtn"))).focus();
}

async function insertLauncherPrompt() {
  const prompt = state.prompts.find(item => item.id === state.launcherId && !item.deletedAt);
  const button = $("#launcherInsertBtn");
  if (!prompt || button.disabled) return;
  if (button.hidden) {
    $("#launcherMissing").textContent = "Wait for Insert in chat or choose Copy prompt.";
    return;
  }
  const id = crypto.randomUUID(), text = launcherText(prompt);
  const detail = JSON.stringify({ id, text });
  // Capture the user's exact choice during the trusted click, before awaiting I/O.
  if (document.dispatchEvent(new CustomEvent("promptKeeperPrepareInsert", { detail, cancelable: true }))) {
    $("#launcherMissing").textContent = "Update and reload the Prompt Keeper extension, or use Copy prompt.";
    return;
  }
  if (!await checkCurrent(prompt, true) || button.disabled || text !== launcherText(prompt)) {
    document.dispatchEvent(new CustomEvent("promptKeeperCancelInsert", { detail }));
    return;
  }
  state.launcherBusy = true;
  updateLauncherPreview();
  try {
    const ok = await new Promise(resolve => {
      const finish = result => { clearTimeout(timer); document.removeEventListener("promptKeeperInsertResult", receive); resolve(result); };
      const timer = setTimeout(() => finish(false), 5000);
      const receive = event => {
        const result = JSON.parse(event.detail);
        if (result.id === id) finish(result.ok);
      };
      document.addEventListener("promptKeeperInsertResult", receive);
      document.dispatchEvent(new CustomEvent("promptKeeperInsert", { detail }));
    });
    if (!ok) {
      $("#launcherMissing").textContent = "Click the message box in your chat and try again, or use Copy prompt.";
      return;
    }
    markPromptUsed(prompt.id);
    await saveStore();
    document.dispatchEvent(new Event("promptKeeperPickerClose"));
  } finally { state.launcherBusy = false; button.disabled = $("#launcherCopyBtn").disabled = false; }
}

async function copyLauncherPrompt() {
  const prompt = state.prompts.find(item => item.id === state.launcherId && !item.deletedAt);
  if (!prompt || $("#launcherCopyBtn").disabled) return;
  if (!await checkCurrent(prompt, true) || $("#launcherCopyBtn").disabled) return;
  state.launcherBusy = true; updateLauncherPreview();
  try {
    if (!await copyText(launcherText(prompt), "Prompt")) { $("#launcherMissing").textContent = "Copy failed. Try again."; return; }
    markPromptUsed(prompt.id);
    void saveStore();
    $("#launcherMissing").textContent = "Copied";
    if (LAUNCHER_MODE && window.webkit?.messageHandlers?.promptKeeper) nativeMessage({ type: "dismiss" });
    else showToast("Prompt copied");
  } finally { state.launcherBusy = false; $("#launcherCopyBtn").disabled = false; }
}

async function openBackups() {
  if (state.backupBusy) return;
  els.settingsDialog.close();
  $("#backupsListView").hidden = false; $("#backupReviewView").hidden = true;
  if (!$("#backupsDialog").open) $("#backupsDialog").showModal();
  $("#backupsStatus").textContent = "Loading backups";
  try {
    const response = await fetch("/api/backups");
    if (!response.ok) throw new Error("Could not load backups. Retry when the local server is available.");
    const payload = await response.json();
    state.meta.sessionToken = payload.sessionToken; state.backupRevision = payload.libraryRevision;
    $("#backupNowBtn").disabled = payload.libraryRevision === "unavailable";
    $("#backupsStatus").textContent = payload.warning || (payload.backups[0] ? `Last backup ${fullTimestamp(payload.backups[0].createdAt)}` : "No backups yet");
    const reasons = { daily: "Daily backup", manual: "Manual backup", migration: "Original library", "before-restore": "Before restoring" };
    $("#backupsList").innerHTML = payload.backups.map(backup => `<article class="backup-row"><div><strong>${escapeHtml(reasons[backup.reason] || "Library backup")}</strong><time datetime="${escapeHtml(backup.createdAt)}">${escapeHtml(fullTimestamp(backup.createdAt))}</time><p>${backup.promptCount} prompts · ${backup.revisionCount} revisions</p></div><button class="btn ghost small" data-review-backup="${escapeHtml(backup.id)}">Review</button></article>`).join("") || '<p class="muted">No backups are available.</p>';
  } catch (error) { $("#backupsStatus").textContent = error.message; }
}

async function reviewBackup(id) {
  if (state.backupBusy) return;
  if (state.saveBlocked || state.saveRevision !== state.savedRevision || state.saveInFlight) { $("#backupsStatus").textContent = "Finish saving your changes before restoring a backup."; return; }
  $("#backupsStatus").textContent = "Verifying backup";
  try {
    const response = await fetch(`/api/backups/${encodeURIComponent(id)}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not verify backup.");
    state.backupReview = payload;
    $("#backupsListView").hidden = true; $("#backupReviewView").hidden = false;
    $("#backupsStatus").textContent = "Backup verified";
    $("#backupReviewTitle").textContent = fullTimestamp(payload.backup.createdAt);
    const counts = status => payload.prompts.filter(prompt => prompt.status === status).length;
    const revisions = n => `${n} revision${n === 1 ? "" : "s"}`;
    const missing = payload.prompts.reduce((sum,p) => sum + (p.status === "add" ? 0 : p.missingRevisions || 0), 0);
    const onlyHistory = missing > 0 && !counts("change") && !counts("add") && !counts("trash");
    const summary = [`${counts("change")} changed`, `${counts("add")} restored`, `${counts("trash")} moved to Trash`, `${counts("unchanged")} unchanged`];
    if (missing) summary.push(`${revisions(missing)} to recover`);
    $("#backupReviewSummary").textContent = onlyHistory ? `${revisions(missing)} to recover · Current prompts unchanged` : summary.join(" · ");
    const labels = { add: "Restore", change: "Change", trash: "Move to Trash", history: "" };
    $("#backupReviewPrompts").innerHTML = payload.prompts.filter(p => p.status !== "unchanged" || p.skippedShortcut).map(p => {
      const label = [labels[p.status], p.colorChange?.map(colorName).join(" → "), p.missingRevisions && "+" + revisions(p.missingRevisions),
        p.skippedShortcut && "Skip " + p.skippedShortcut, p.keptShortcut && "Keep " + p.keptShortcut].filter(Boolean).join(" · ");
      return `<div><span>${escapeHtml(p.title)}</span><small>${escapeHtml(label)}</small></div>`;
    }).join("") || '<p class="muted">All prompt content and revisions already match this backup.</p>';
    $("#backupRestoreSafety").textContent = payload.recovering ? "The damaged database will be preserved before recovery."
      : onlyHistory ? "Only missing revisions will be added. Your current prompts will stay as they are."
      : "Your current library will be backed up first." + (missing ? " Choose “Restore history only” to add revisions without replacing text or moving items to Trash." : "");
    if (payload.prompts.some(p => p.skippedShortcut)) {
      $("#backupRestoreSafety").textContent += " Duplicate shortcuts will be skipped. Choose a new shortcut in Edit.";
    }
    $("#restoreHistoryBtn").hidden = !missing || onlyHistory;
    $("#restoreBackupBtn span").textContent = onlyHistory ? "Restore history" : "Restore backup";
    state.backupReview.onlyHistory = onlyHistory;
    $("#restoreBackupBtn").disabled = !payload.recovering && payload.prompts.every(prompt => prompt.status === "unchanged");
  } catch (error) { $("#backupsStatus").textContent = error.message; }
}

async function restoreBackup(historyOnly = false) {
  if (state.backupBusy || !state.backupReview || $("#restoreBackupBtn").disabled) return;
  historyOnly ||= state.backupReview.onlyHistory;
  state.backupBusy = true; $("#restoreBackupBtn").disabled = $("#restoreHistoryBtn").disabled = true;
  $("#backupsStatus").textContent = historyOnly ? "Restoring history" : "Restoring backup";
  try {
    const response = await fetch(`/api/backups/${encodeURIComponent(state.backupReview.backup.id)}/restore`, { method: "POST", headers: requestHeaders({ "If-Match": state.backupReview.libraryRevision }), body: JSON.stringify({ historyOnly }) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Restore failed. Your library has not been replaced.");
    state.savedRevision = state.saveRevision; state.saveBlocked = false;
    localStorage.removeItem(DRAFT_KEY);
    await loadStore();
    $("#backupsDialog").close();
    showToast(historyOnly ? "Missing revisions restored." : "Backup restored. Your previous library is recoverable in Backups.");
  } catch (error) { $("#backupsStatus").textContent = error.message; }
  finally { state.backupBusy = false; $("#restoreBackupBtn").disabled = $("#restoreHistoryBtn").disabled = false; }
}

function scheduleSave() {
  state.saveRevision += 1;
  persistDraft();
  if (state.saveBlocked) return;
  setSaveState("Saving changes");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveStore, 350);
}

async function saveStore() {
  clearTimeout(state.saveTimer);
  if (!state.loaded || state.saveInFlight || state.saveBlocked) return;
  state.saveInFlight = true;
  const revision = state.saveRevision;
  setSaveState("Saving changes");
  els.retrySaveBtn.hidden = true;
  let succeeded = false;
  try {
    const submitted = changedPrompts();
    const changes = submitted.map(({ prompt, previous }) => {
      const known = new Set(previous?.versions?.map(version => version.id));
      return { ...prompt, versions: (prompt.versions || []).filter(version => !known.has(version.id)) };
    });
    const response = await fetch("/api/state", {
      method: "PUT",
      headers: requestHeaders({ "If-Match": state.serverRevision, "X-Prompt-Keeper-Response": "changes" }),
      body: JSON.stringify({ changes }),
    });
    if (response.status === 409 || response.status === 403) {
      state.rebaseAttempts += 1;
      if (state.rebaseAttempts > 3) throw new Error("The library is changing in another window. Wait a moment and retry");
      const latestResponse = await fetch("/api/state");
      if (!latestResponse.ok) throw new Error("Unable to check the latest library.");
      const latest = await latestResponse.json();
      const merged = mergePrompts(state.basePrompts, state.prompts, latest.store.prompts);
      if (merged.conflicts.length) {
        state.saveBlocked = true;
        showRecovery("Another window edited the same prompt. Keep both versions to preserve your work.", { prompts: state.prompts, basePrompts: state.basePrompts, revision: state.serverRevision });
        els.recoverDraftBtn.textContent = "Keep both versions";
        setSaveState("Save conflict");
        return;
      }
      state.prompts = merged.prompts;
      state.basePrompts = latest.store.prompts.slice();
      state.serverRevision = latest.revision;
      setWorkspaceMeta(latest.meta);
      succeeded = true;
      state.saveRevision += 1;
      persistDraft();
      render();
      explainCollisions(merged.collisions);
      return;
    }
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Save failed");
    let saved = payload.store?.prompts;
    if (Array.isArray(payload.changes)) {
      const base = promptsById(state.basePrompts);
      const updates = restoreVersions(payload.changes, base);
      for (const prompt of updates) base.set(prompt.id, prompt);
      saved = [...base.values()];
      // Preserve typing that followed this request while accepting normalization of other rows.
      if (revision !== state.saveRevision) {
        const sent = promptsById(submitted.map(item => item.prompt));
        state.prompts = state.prompts.map(p => p === sent.get(p.id) ? base.get(p.id) : p);
      }
    }
    if (!Array.isArray(saved) || !payload.revision) throw new Error("Invalid save response");
    // Apply server normalization only when no edits arrived during this request.
    state.savedRevision = revision;
    state.rebaseAttempts = 0;
    state.serverRevision = payload.revision;
    state.basePrompts = saved.slice();
    succeeded = true;
    if (revision === state.saveRevision) {
      state.prompts = saved;
      if (!LAUNCHER_MODE) {
        if (selectedPrompt()) { renderVersions(selectedPrompt()); renderAuditDates(selectedPrompt()); }
        renderFilters();
        renderList();
        hydrateIcons();
      }
      localStorage.removeItem(DRAFT_KEY);
      if (!state.recoveryDraft) els.recoveryBanner.hidden = true;
      setSaveState("All changes saved");
      if (captured && captureAction === "save") closeCaptureWindow();
    } else {
      persistDraft();
    }
  } catch (error) {
    state.rebaseAttempts = 0;
    setSaveState("Changes not saved");
    els.retrySaveBtn.hidden = false;
    const safety = state.draftAvailable ? "Your edits are kept on this device." : "Your edits are only in this window. Download them before closing.";
    showRecovery(`${error.message === "Failed to fetch" ? "The local server is unavailable" : error.message}. ${safety}`);
    showToast("Changes are safe in this window. Retry when you're ready.");
  } finally {
    state.saveInFlight = false;
    if (succeeded && revision !== state.saveRevision) void saveStore();
  }
}

async function loadStore() {
  const [response, suggestions] = await Promise.all([fetch("/api/state"), LAUNCHER_MODE ? [] : loadSuggestions()]);
  if (!response.ok) throw new Error("Unable to load prompt store.");
  const payload = await response.json();
  acceptLibrary(payload);
  state.loaded = true;
  els.newPromptBtn.disabled = false;
  $("#quickLaunchBtn").disabled = false;
  $("#launcherSearch").disabled = false;
  state.suggestions = suggestions;
  if (state.meta.backupWarning) showToast(state.meta.backupWarning);
  state.cwd = localStorage.getItem("promptKeeper.cwd") || state.meta.defaultCwd || "";
  state.sort = localStorage.getItem("promptKeeper.sort") || "smart";
  state.mode = localStorage.getItem("promptKeeper.mode") || "library";
  if (LAUNCHER_MODE) {
    setSaveState("All changes saved");
    return;
  }
  state.selectedCollection = localStorage.getItem("promptKeeper.selectedCollection") || "";
  if (state.mode !== "library" && state.mode !== "foundry") state.mode = "library";
  state.selectedId = localStorage.getItem("promptKeeper.selectedId") || state.prompts.find((p) => !p.deletedAt)?.id || "";
  state.selectedSuggestionId = localStorage.getItem("promptKeeper.selectedSuggestionId") || state.suggestions[0]?.id || "";
  if (!selectedPrompt() || selectedPrompt().deletedAt) state.selectedId = state.prompts.find((p) => !p.deletedAt)?.id || "";
  if (!selectedSuggestion()) state.selectedSuggestionId = state.suggestions[0]?.id || "";
  els.cwdInput.value = state.cwd;
  els.sortSelect.value = state.sort;
  setSaveState("All changes saved");
  try {
    const drafts = Object.keys(localStorage).filter((key) => key === "promptKeeper.draft" || key.startsWith("promptKeeper.draft.")).flatMap((key) => {
      try {
        const draft = JSON.parse(localStorage.getItem(key));
        if (!Array.isArray(draft?.prompts) || !Array.isArray(draft?.basePrompts)) return [];
        const current = promptsById(state.prompts);
        const prompts = restoreVersions(draft.prompts, current);
        const basePrompts = restoreVersions(draft.basePrompts, current);
        if (prompts.every(prompt => JSON.stringify(prompt) === JSON.stringify(current.get(prompt.id)))) {
          localStorage.removeItem(key);
          return [];
        }
        return [{ ...draft, prompts, basePrompts, key }];
      } catch { return []; }
    }).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    if (drafts.length) {
      showRecovery("Unfinished edits are available on this device.", drafts[0]);
      els.recoverDraftBtn.textContent = "Restore draft";
    }
  } catch { /* The server library remains usable if browser recovery storage is disabled. */ }
  render();
}

async function loadSuggestions() {
  try {
    const response = await fetch("./data/suggestions.json");
    if (!response.ok) throw new Error("No suggestions found.");
    const payload = await response.json();
    const suggestions = Array.isArray(payload.suggestions) ? payload.suggestions : [];
    return suggestions.map((suggestion, index) => ({
      id: cleanString(suggestion.id, `suggestion-${index}`),
      title: cleanString(suggestion.title, "Untitled suggestion"),
      collection: cleanString(suggestion.collection, "Foundry"),
      tags: cleanTags(suggestion.tags || []),
      why: cleanString(suggestion.why),
      content: cleanString(suggestion.content),
    }));
  } catch (error) {
    showToast("Suggestion catalog failed to load");
    return [];
  }
}

function renderFilters() {
  const active = state.prompts.filter((prompt) => !prompt.deletedAt);
  const recentCount = active.filter((prompt) => prompt.lastUsedAt).length;
  const views = [
    ["all", "All prompts", "files", active.length],
    ["favorites", "Favorites", "star", active.filter((prompt) => prompt.favorite).length],
    ["recent", "Recent", "clock-3", recentCount],
    ["commands", commandCollection, "terminal", active.filter(isCommand).length],
    ["trash", "Trash", "trash-2", state.prompts.length - active.length],
    ["foundry", "Discover", "compass", state.suggestions.length],
  ];

  els.viewFilters.innerHTML = views
    .map(
      ([id, label, iconName, count]) => `
        <button class="filter-btn ${
          id === "foundry" ? (state.mode === "foundry" ? "active" : "") : state.mode === "library" && state.view === id ? "active" : ""
        }" type="button" data-view="${id}" ${(state.mode === "foundry" ? "foundry" : state.view) === id ? 'aria-current="page"' : ""}>
          <span class="filter-label">${icon(iconName)}<span>${label}</span></span>
          <span class="count-pill">${count}</span>
        </button>
      `,
    )
    .join("");

  const counts = tagCounts();
  els.clearTagsBtn.hidden = !state.selectedTags.size;
  els.tagFilterSummary.textContent = state.selectedTags.size
    ? `${state.selectedTags.size} active`
    : String(counts.length);
  if (state.selectedTags.size) els.tagFilterGroup.open = true;
  els.tagFilters.innerHTML =
    counts
      .map(
        ([tag, count]) => `
          <button class="tag-btn ${state.selectedTags.has(tag) ? "active" : ""}" type="button" data-tag="${escapeHtml(tag)}" aria-pressed="${state.selectedTags.has(tag)}">
            <span class="tag-label"><span>${escapeHtml(tag)}</span></span>
            <span class="count-pill">${count}</span>
          </button>
        `,
      )
      .join("") || `<div class="no-vars">No tags</div>`;

  const collections = collectionCounts();
  if (state.selectedCollection && !collections.some(([collection]) => collection === state.selectedCollection)) {
    state.selectedCollection = "";
    localStorage.removeItem("promptKeeper.selectedCollection");
  }
  els.packFilterSummary.textContent = state.selectedCollection || String(collections.length);
  els.clearCollectionBtn.hidden = !state.selectedCollection;
  els.collectionOptions.innerHTML = collections.map(([name]) => `<option value="${escapeHtml(name)}"></option>`).join("");
  if (state.selectedCollection) els.packFilterGroup.open = true;
  els.collectionFilters.innerHTML =
    collections
      .map(
        ([collection, count]) => `
          <button class="tag-btn ${state.selectedCollection === collection ? "active" : ""}" type="button" data-collection="${escapeHtml(collection)}" aria-pressed="${state.selectedCollection === collection}">
            <span class="tag-label"><span class="collection-dot" data-color="${collectionColor(collection)}"></span><span>${escapeHtml(collection)}</span></span>
            <span class="count-pill">${count}</span>
          </button>
        `,
      )
      .join("") || `<div class="no-vars">No collections</div>`;
}

function renderColorFilters(counts) {
  const selected = state.selectedColor;
  const available = promptColors.filter(color => counts.has(color) || selected === color);
  $("#colorFilterGroup").hidden = !available.length && selected === null;
  $("#colorFilterSummary").textContent = selected === null ? String(available.length) : colorName(selected);
  $("#clearColorBtn").hidden = selected === null;
  if (counts.has("") || selected === "") available.push("");
  $("#colorFilters").innerHTML = available.map(color => `
    <button class="tag-btn ${selected === color ? "active" : ""}" type="button" aria-pressed="${selected === color}" data-filter-color="${color}">
      <span class="tag-label"><span class="color-dot" data-prompt-color="${color}"></span>${colorName(color)}</span>
      <span class="count-pill">${counts.get(color) || 0}</span>
    </button>`).join("");
}

function resetFilters({ view = "all" } = {}) {
  state.listLimit = 60;
  state.search = "";
  state.selectedTags.clear();
  state.selectedCollection = "";
  state.selectedColor = null;
  state.view = view;
  els.searchInput.value = "";
  localStorage.setItem("promptKeeper.selectedCollection", "");
  render();
}

function setFocusMode(enabled) {
  state.focusMode = enabled;
  document.body.classList.toggle("writing-mode", enabled);
  els.focusBtn.innerHTML = icon(enabled ? "minimize-2" : "maximize-2");
  els.focusBtn.title = enabled ? "Exit focus" : "Focus editor";
  els.focusBtn.setAttribute("aria-label", els.focusBtn.title);
  els.focusBtn.setAttribute("aria-pressed", String(enabled));
  if (enabled) els.contentInput.focus();
  hydrateIcons();
}

// Keep only the visible page. Reuse unchanged cards while typing, searching and sorting.
let visibleCards = new Map();
function makeCard(prompt) {
  const needsInputs = itemVariables(prompt).length > 0;
  const template = document.createElement("template");
  template.innerHTML = `
    <article class="prompt-card" data-prompt-id="${escapeHtml(prompt.id)}">
      <button class="card-select" type="button" aria-label="Open ${escapeHtml(prompt.title)}"></button>
      <span class="card-top">
        <span class="card-title">${escapeHtml(prompt.title)}</span>
        ${prompt.deletedAt ? colorBadge(prompt.color) : `
          <button class="card-color" type="button" title="${prompt.color ? "Change color" : "Set color"}" aria-label="Color for ${escapeHtml(prompt.title)}, ${colorName(prompt.color)}" aria-haspopup="dialog" aria-controls="colorPicker">
            ${colorBadge(prompt.color) || icon("palette")}
          </button>`}
        ${prompt.favorite ? icon("star", "star-icon") : ""}
      </span>
      <span class="card-body">${escapeHtml(prompt.content || "Empty prompt")}</span>
      <span class="card-bottom"><span class="collection-dot" data-color="${collectionColor(prompt.collection)}"></span><span class="card-collection">${escapeHtml(cleanCollection(prompt.collection))}</span><span>&middot; ${prompt.deletedAt ? "In Trash" : `<time datetime="${escapeHtml(prompt.updatedAt)}" title="Last edited ${escapeHtml(fullTimestamp(prompt.updatedAt))}">${escapeHtml(relativeDate(prompt.updatedAt))}</time>`}</span></span>
      ${prompt.deletedAt ? "" : `<button class="card-quick" type="button" title="${isCommand(prompt) ? "Copy command" : needsInputs ? "Fill in prompt" : "Copy prompt"}" aria-label="Use ${escapeHtml(prompt.title)}" data-copy-prompt-id="${escapeHtml(prompt.id)}">${icon(needsInputs ? "arrow-up-right" : "copy")}</button>`}
    </article>
  `;
  return template.content.firstElementChild;
}

function renderCards(prompts) {
  const next = new Map();
  const visible = new Set(prompts);
  for (const [prompt, card] of visibleCards) if (!visible.has(prompt)) card.remove();
  prompts.forEach((prompt, index) => {
    const card = visibleCards.get(prompt) || makeCard(prompt);
    next.set(prompt, card);
    const active = prompt.id === state.selectedId;
    if (card.classList.contains("active") !== active) {
      card.classList.toggle("active", active);
      const button = card.querySelector(".card-select");
      if (active) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    const time = card.querySelector("time");
    if (time) {
      const label = relativeDate(prompt.updatedAt);
      if (time.textContent !== label) time.textContent = label;
    }
    const current = els.promptList.children[index];
    if (card !== current) els.promptList.insertBefore(card, current || null);
  });
  while (els.promptList.children.length > prompts.length) els.promptList.lastElementChild.remove();
  visibleCards = next;
}

function renderList() {
  const commands = state.mode === "library" && state.view === "commands";
  els.newPromptBtn.querySelector("span").textContent = commands ? "New command" : "New prompt";
  els.emptyNewBtn.querySelector("span").textContent = commands ? "New command" : "New prompt";
  els.emptyState.querySelector("h2").textContent = commands ? "Select a command" : "Select a prompt";
  const filters = [state.search.trim(), state.selectedCollection, state.selectedColor !== null && colorName(state.selectedColor), ...[...state.selectedTags].map(tag => `#${tag}`)].filter(Boolean);
  els.activeFilters.textContent = filters.join(" · ");
  els.activeFilters.hidden = !filters.length;
  els.resetFiltersBtn.hidden = !filters.length;
  els.emptyNewBtn.hidden = Boolean(filters.length);
  if (state.mode !== "library" && state.focusMode) setFocusMode(false);
  els.searchInput.placeholder = state.mode === "foundry" ? "Search templates" : commands ? "Search your commands" : "Search your prompts";
  els.searchInput.setAttribute("aria-label", els.searchInput.placeholder);
  els.listContext.hidden = state.mode === "foundry" || state.view === "recent" || state.view === "trash";
  const total = state.prompts.filter(p => !p.deletedAt).length;
  els.libraryTotal.textContent = `${countLabel(total, "item")} in your library`;
  els.foundryToggleBtn.classList.toggle("active", state.mode === "foundry");

  if (state.mode === "foundry") {
    $("#colorFilterGroup").hidden = true;
    visibleCards.clear();
    renderSuggestionList();
    return;
  }

  els.listTitle.textContent = ({all:"All prompts",favorites:"Favorites",recent:"Recently used",commands:commandCollection,trash:"Trash"})[state.view] || "All prompts";
  els.backToLibraryBtn.querySelector("span").textContent = els.listTitle.textContent;
  els.sortSelect.hidden = state.view === "recent" || state.view === "trash";
  const colorCounts = new Map();
  const prompts = filterPrompts(colorCounts);
  renderColorFilters(colorCounts);
  if (!state.editing && !prompts.some((p) => p.id === state.selectedId)) {
    state.selectedId = prompts[0]?.id || "";
    state.variables = Object.create(null);
  }
  els.resultCount.textContent = String(prompts.length);
  renderCards(prompts.slice(0, state.listLimit));
  if (!prompts.length) {
    if (filters.length) {
      els.promptList.innerHTML = `<div class="search-empty">${icon("search")}<strong>No matching ${commands ? "commands" : "prompts"}</strong><p>Try another search or clear your filters.</p><button class="btn ghost" data-empty-action="clear">Clear search &amp; filters</button></div>`;
    } else if (commands) {
      els.promptList.innerHTML = '<div class="search-empty"><strong>Save your first command</strong><p>Keep commands here to copy into Terminal or PowerShell.</p><button class="btn ghost" data-empty-action="new">New command</button><button class="mini-btn" data-empty-action="reconnect">Add Desktop Commander reconnect command</button></div>';
    } else {
      const emptyViews = {
        trash: ["Trash is empty", "Moved prompts will appear here."],
        favorites: ["No favorites yet", "Star an item to find it here."],
        recent: ["No recent prompts", "Items you use will appear here."],
      };
      const [heading, hint] = emptyViews[state.view] || ["Your library starts here", "Create your first prompt."];
      els.promptList.innerHTML = `<div class="search-empty">${icon(state.view === "trash" ? "trash-2" : "files")}<strong>${heading}</strong><p>${hint}</p><button class="btn ghost" data-empty-action="${total ? "reset" : "new"}">${total ? "Show all prompts" : "New prompt"}</button></div>`;
    }
  }
  if (prompts.length > state.listLimit) els.promptList.insertAdjacentHTML("beforeend", `<button class="btn ghost load-more" data-empty-action="more">Show more (${prompts.length - state.listLimit})</button>`);
}

function savedSuggestion(suggestion) {
  const command = isCommand(suggestion);
  return state.prompts.find(p => !p.deletedAt && isCommand(p) === command &&
    (command ? p.content === suggestion.content : p.content.trim() === suggestion.content.trim()));
}

function renderSuggestionList() {
  els.listTitle.textContent = "Discover";
  els.backToLibraryBtn.querySelector("span").textContent = "Discover";
  els.sortSelect.hidden = true;
  const suggestions = filterSuggestions();
  if (suggestions.length && !suggestions.some((suggestion) => suggestion.id === state.selectedSuggestionId)) {
    state.selectedSuggestionId = suggestions[0].id;
    localStorage.setItem("promptKeeper.selectedSuggestionId", state.selectedSuggestionId);
  } else if (!suggestions.length) {
    state.selectedSuggestionId = "";
  }

  els.resultCount.textContent = String(suggestions.length);
  els.promptList.innerHTML =
    suggestions
      .map((suggestion) => {
        const added = savedSuggestion(suggestion);
        return `
          <article class="prompt-card suggestion-card ${suggestion.id === state.selectedSuggestionId ? "active" : ""}" data-suggestion-id="${escapeHtml(suggestion.id)}">
            <button class="card-select" type="button" aria-label="Open ${escapeHtml(suggestion.title)}"></button>
            <span class="card-top">
              <span class="card-title">${escapeHtml(suggestion.title)}</span>
              ${added ? icon("check", "added-icon") : ""}
            </span>
            <span class="card-body">${escapeHtml(suggestion.why || suggestion.content)}</span>
            <span class="card-bottom"><span class="collection-dot" data-color="1"></span>${escapeHtml(suggestion.collection)}</span>
            <button class="card-quick" type="button" title="${added ? "Open in library" : "Add to library"}" aria-label="${added ? "Open" : "Add"} ${escapeHtml(suggestion.title)}" data-import-suggestion-id="${escapeHtml(suggestion.id)}">${icon(added ? "arrow-up-right" : "plus")}</button>
          </article>
        `;
      })
      .join("") || `<div class="search-empty"><strong>No matching templates</strong><p>Try fewer words or clear your filters.</p><button class="btn ghost" data-empty-action="reset">Clear search & filters</button></div>`;
}

function renderVariables(prompt) {
  const names = itemVariables(prompt), options = inputOptions(prompt);
  els.variableSection.hidden = !names.length;
  for (const key of Object.keys(state.variables)) {
    if (!names.includes(key)) delete state.variables[key];
  }
  els.detailsSummary.textContent = `${prompt.tags.length} tags`;
  els.clearVarsBtn.hidden = !names.length;
  els.variableFields.innerHTML =
    names
      .map(
        (name) => `
          <div class="var-field">
            <label for="var-${escapeHtml(name)}">${escapeHtml(name.replaceAll("_", " "))}</label>
            ${inputControl(`id="var-${escapeHtml(name)}" data-var="${escapeHtml(name)}"`, name, state.variables, options, escapeHtml)}
          </div>
        `,
      )
      .join("") || `<div class="no-vars">No blanks to fill. This prompt is ready to use.</div>`;
}

function renderPromptBrief(prompt) {
  els.promptBrief.textContent = `${wordCountLabel(prompt.content)} · ${countLabel(itemVariables(prompt).length, "input")}`;
}

function tagSuggestionPool(prompt) {
  const currentTags = new Set(cleanTags(prompt?.tags || []));
  const defaults = ["code", "debugging", "design", "planning", "product", "qa", "research", "writing"];
  const counts = new Map();
  for (const tag of defaults) counts.set(tag, 1);
  for (const item of [...state.prompts, ...state.suggestions]) {
    for (const tag of cleanTags(item.tags || [])) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([tag]) => !currentTags.has(tag))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([tag]) => tag);
}

function renderTagEditor(prompt) {
  const tags = cleanTags(prompt.tags || []);
  els.tagEditorList.innerHTML = tags.length
    ? tags
        .map(
          (tag) => `
            <button class="tag-pill" type="button" data-remove-tag="${escapeHtml(tag)}" title="Remove ${escapeHtml(tag)}">
              <span>${escapeHtml(tag)}</span>${icon("x")}
            </button>
          `,
        )
        .join("")
    : `<span class="tag-empty">No tags yet</span>`;

  const suggestions = tagSuggestionPool(prompt).slice(0, 5);
  els.tagSuggestions.innerHTML = suggestions
    .map(
      (tag) => `
        <button class="tag-suggestion" type="button" data-add-tag="${escapeHtml(tag)}">
          ${icon("plus")}<span>${escapeHtml(tag)}</span>
        </button>
      `,
    )
    .join("");
}

function refreshAfterTagChange() {
  const prompt = selectedPrompt();
  if (!prompt) return;
  renderPromptBrief(prompt);
  renderTagEditor(prompt);
  renderFilters();
  renderList();
  hydrateIcons();
  scheduleSave();
}

function addTagsToSelected(value) {
  const prompt = selectedPrompt();
  if (!prompt) return false;
  const incoming = cleanTags(value);
  if (!incoming.length) return false;
  const nextTags = cleanTags([...prompt.tags, ...incoming]);
  const changed = nextTags.length !== cleanTags(prompt.tags).length;
  els.tagInput.value = "";
  if (!changed) {
    showToast(incoming.length === 1 ? "Tag already exists" : "Tags already exist");
    return false;
  }
  updatePrompt(prompt.id, { tags: nextTags });
  refreshAfterTagChange();
  showToast(incoming.length === 1 ? "Tag added" : "Tags added");
  return true;
}

function removeTagFromSelected(tag) {
  const prompt = selectedPrompt();
  if (!prompt) return;
  const clean = cleanTag(tag);
  const nextTags = cleanTags(prompt.tags).filter((item) => item !== clean);
  state.selectedTags.delete(clean);
  updatePrompt(prompt.id, { tags: nextTags });
  refreshAfterTagChange();
  showToast("Tag removed");
}

function renderVersions(prompt) {
  if (state.historyPromptId !== prompt.id) { state.historyPromptId = prompt.id; state.historyLimit = 10; }
  const versions = Array.isArray(prompt.versions) ? prompt.versions : [];
  els.versionCount.textContent = String(versions.length);
  const groups = [];
  for (const version of versions) {
    const previous = groups.at(-1);
    if (version.sessionId && previous?.[0].sessionId === version.sessionId) previous.push(version);
    else groups.push([version]);
  }
  const row = (version, label = version.label || "Saved revision") => `
          <article class="version-row">
            <div>
              <details><summary>${escapeHtml(label)}</summary><div class="revision-meta"><strong>${escapeHtml(version.title)}</strong><span>${escapeHtml(cleanCollection(version.collection))}${version.tags?.length ? ` / ${escapeHtml(version.tags.join(", "))}` : ""}</span>${version.updatedAt ? `<span>Last edited ${escapeHtml(fullTimestamp(version.updatedAt))}</span>` : ""}</div><pre class="history-preview">${escapeHtml(version.content)}</pre>${version.notes ? `<div class="revision-notes"><strong>Notes</strong><p>${escapeHtml(version.notes)}</p></div>` : ""}</details>
              <time datetime="${escapeHtml(version.createdAt)}" title="${escapeHtml(version.createdAt)}">${escapeHtml(fullTimestamp(version.createdAt))}</time>
            </div>
            <button class="mini-btn" type="button" data-compare-version-id="${escapeHtml(version.id)}">${icon("git-compare-arrows")}Compare</button>
          </article>
        `;
  els.versionList.innerHTML = groups.slice(0, state.historyLimit).map(group => group.length === 1 ? row(group[0]) : `<section class="history-session">${row(group.at(-1), "Before this editing session")}<details class="session-checkpoints"><summary>${group.length - 1} intermediate checkpoint${group.length === 2 ? "" : "s"}</summary>${group.slice(0, -1).map(version => row(version)).join("")}</details></section>`).join("") || `<div class="history-empty">${icon("history")}<span>No previous revisions</span></div>`;
  if (groups.length > state.historyLimit) els.versionList.insertAdjacentHTML("beforeend", `<button class="mini-btn history-more" data-more-versions>Show earlier revisions (${groups.length - state.historyLimit})</button>`);
}

function renderDetail() {
  if (!state.editing && state.focusMode) setFocusMode(false);
  if (state.mode === "foundry") {
    renderSuggestionDetail();
    return;
  }

  const prompt = selectedPrompt();
  els.emptyState.hidden = Boolean(prompt);
  els.suggestionContent.hidden = true;
  els.detailContent.hidden = !prompt;

  if (!prompt) {
    if (state.focusMode) setFocusMode(false);
    hydrateIcons();
    return;
  }

  const deleted = Boolean(prompt.deletedAt);
  const command = isCommand(prompt);
  $("#useInChat").hidden = command;
  $("#previewLabel").textContent = command ? "Command preview" : "Prompt preview";
  $("#useModeLabel").textContent = command ? "Use command" : "Use prompt";
  $("#contentLabel").textContent = command ? "Command" : "Prompt";
  els.contentInput.setAttribute("aria-label", command ? "Command content" : "Prompt content");
  els.renderedPrompt.classList.toggle("terminal-text", command);
  $("#commandNotes").textContent = command ? prompt.notes || "" : "";
  $("#commandNotes").hidden = !command || !prompt.notes?.trim();
  els.contentInput.classList.toggle("terminal-text", command);
  els.contentInput.spellcheck = !command;
  els.improvePromptBtn.hidden = command;
  els.useTitle.textContent = prompt.title;
  renderAgentVisibility();
  els.useMeta.innerHTML = `<span class="collection-label"><span class="collection-dot" data-color="${collectionColor(prompt.collection)}"></span>${escapeHtml(cleanCollection(prompt.collection))}</span>${deleted ? colorBadge(prompt.color) : ""}`;
  renderAuditDates(prompt);
  els.useTags.innerHTML = prompt.tags.map((tag) => `<span class="chip">${escapeHtml(tag)}</span>`).join("");
  els.useTags.hidden = !prompt.tags.length;
  els.trashNotice.hidden = !deleted;
  els.editToggleBtn.hidden = deleted;
  setButtonColor($("#promptColorBtn"), prompt.color);
  $("#promptColorBtn").hidden = deleted;
  els.favoriteBtn.hidden = deleted;
  els.promptMenu.hidden = deleted;
  els.editorToolbar.hidden = deleted;
  els.saveVersionBtn.hidden = deleted;
  els.favoriteBtn.setAttribute("aria-pressed", String(Boolean(prompt.favorite)));
  els.favoriteBtn.title = prompt.favorite ? "Remove from favorites" : "Add to favorites";
  els.favoriteBtn.setAttribute("aria-label", els.favoriteBtn.title);
  els.toolsPanel.hidden = deleted || command;
  els.useView.hidden = deleted || state.editing;
  els.editView.hidden = deleted || !state.editing;
  for (const [tab, active] of [[els.editToggleBtn, state.editing], [els.useModeBtn, !state.editing]]) {
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.classList.toggle("active", active);
  }
  $("#shortcutInput").value = prompt.shortcut || "";
  $("#pinInput").checked = Boolean(prompt.pinned);
  $("#inputSyntax").hidden = command;
  els.titleInput.value = prompt.title;
  els.collectionInput.value = cleanCollection(prompt.collection);
  if (document.activeElement !== els.tagInput) els.tagInput.value = "";
  els.contentInput.value = prompt.content;
  els.notesInput.value = prompt.notes || "";
  els.favoriteBtn.classList.toggle("primary", prompt.favorite);
  renderPromptBrief(prompt);
  renderTagEditor(prompt);
  renderOptimizerBrief(prompt);
  renderVariables(prompt);
  renderVersions(prompt);
  els.codexModeBtn.classList.toggle("active", state.runTool === "codex-exec");
  els.claudeModeBtn.classList.toggle("active", state.runTool === "claude-print");
  els.codexModeBtn.setAttribute("aria-pressed", String(state.runTool === "codex-exec"));
  els.claudeModeBtn.setAttribute("aria-pressed", String(state.runTool === "claude-print"));
  const available = state.runTool === "codex-exec" ? state.meta.tools?.codexExec : state.meta.tools?.claudePrint;
  els.runBtn.disabled = state.running || !available;
  els.toolStatus.textContent = available ? "Uses your local CLI account. Provider usage may apply." : `${state.runTool === "codex-exec" ? "Codex" : "Claude"} CLI is not installed or not on PATH. You can still copy the command.`;
  els.runOutput.hidden = !state.runResults.has(prompt.id);
  els.runOutput.textContent = state.runResults.get(prompt.id) || "";
  refreshUsePreview();
}

function renderSuggestionDetail() {
  const suggestion = selectedSuggestion();
  els.detailContent.hidden = true;
  els.emptyState.hidden = Boolean(suggestion);
  els.suggestionContent.hidden = !suggestion;

  if (!suggestion) {
    hydrateIcons();
    return;
  }

  els.suggestionCollection.textContent = suggestion.collection;
  els.suggestionTitle.textContent = suggestion.title;
  els.suggestionWhy.textContent = suggestion.why;
  els.suggestionTags.innerHTML = suggestion.tags.map((tag) => `<span class="chip">${escapeHtml(tag)}</span>`).join("");
  els.suggestionPrompt.textContent = suggestion.content;
  const added = savedSuggestion(suggestion);
  els.addSuggestionBtn.innerHTML = `${icon(added ? "arrow-up-right" : "plus")}<span>${added ? "Open in library" : "Add to library"}</span>`;
}

function render() {
  renderFilters();
  renderList();
  renderDetail();
  hydrateIcons();
}

function agentVisibility(prompt) {
  if (prompt?.kind === "private") return "Encrypted and hidden from MCP agents";
  if (prompt?.deletedAt) return "Hidden from MCP agents";
  const access = state.agentAccess;
  if (!access) return "Agent access unavailable";
  if (access.mode === "off") return "MCP access off";
  const visible = access.mode === "selected" ? access.ids.includes(prompt?.id) : !isCommand(prompt);
  return visible ? "Visible to MCP agents" : "Hidden from MCP agents";
}

function renderAgentVisibility() {
  const prompt = selectedPrompt();
  $("#itemAgentLabel").textContent = agentVisibility(prompt);
  const capture = agentVisibility({ kind: $("#captureType").value });
  $("#captureVisibility").textContent = capture === "Visible to MCP agents" ? capture + " after saving" : capture;
  const launched = state.prompts.find(p => p.id === state.launcherId);
  if (launched) {
    $("#launcherPromptCollection").textContent = [launched.collection, cleanColor(launched.color) && colorName(launched.color),
      agentVisibility(launched)].filter(Boolean).join(" · ");
  }
}

function configureCapture() {
  renderAgentVisibility();
  const command = $("#captureType").value === "command";
  const privatePrompt = $("#captureType").value === "private";
  $("#captureHeading").textContent = privatePrompt ? "New private prompt" : command ? "New terminal command" : "New prompt";
  $("#captureLabel").textContent = command ? "Command" : "Prompt";
  $("#captureSave").textContent = privatePrompt ? "Continue to Private" : command ? "Save command" : "Create prompt";
  $('#captureForm [data-lucide="plus"]').toggleAttribute("hidden", privatePrompt);
  $('#captureForm [data-lucide="lock-keyhole"]').toggleAttribute("hidden", !privatePrompt);
  els.captureTitle.placeholder = command ? "e.g. List running containers" : "e.g. Research a company";
  els.captureContent.placeholder = privatePrompt ? "Write or paste a private prompt" : command ? "Paste a terminal command" : "Write a prompt with {{inputs}} when needed";
  els.captureTitle.spellcheck = !privatePrompt && !captured;
  els.captureContent.spellcheck = !privatePrompt && !captured && !command;
  els.captureContent.classList.toggle("terminal-text", command);
}
const captured = new URLSearchParams(location.search).has("capture");
let captureAction = "";
function closeCaptureWindow() {
  document.dispatchEvent(new Event("promptKeeperCaptureClose"));
}
function reviewSelection() {
  document.addEventListener("promptKeeperCapture", event => {
    const text = event.detail;
    if (!text) {
      showToast(text === "" ? "Select up to 200,000 characters." : "Selection expired. Select the text again.");
      return;
    }
    $("#captureType").value = "prompt";
    els.captureContent.value = text;
    els.captureTitle.value = text.trim().split(/\r?\n/, 1)[0].slice(0, 68).trim();
    createPrompt();
    els.captureTitle.select();
  }, { once: true });
  document.dispatchEvent(new Event("promptKeeperRequestCapture"));
}

function similarPrompt() {
  if ($("#captureType").value === "private") return;
  const command = $("#captureType").value === "command";
  const normalize = s => command ? s.trim() : s.toLowerCase().trim().replace(/\s+/gu, " ");
  const text = normalize(els.captureContent.value);
  if (!text) return;
  const words = s => new Set(s.match(/[\p{L}\p{N}_]+/gu));
  const terms = !command && text.length <= 12000 ? words(text) : null;
  let match;
  for (const p of state.prompts) {
    if (p.deletedAt || isCommand(p) !== command) continue;
    const existing = normalize(p.content);
    if (existing === text) return { p, exact: true };
    if (!terms || terms.size < 8 || existing.length > 12000 || Math.abs(existing.length - text.length) > text.length * .25) continue;
    const tokens = words(existing);
    let common = 0;
    for (const word of terms) if (tokens.has(word)) common++;
    const score = 2 * common / (terms.size + tokens.size);
    if (score >= .88 && score > (match?.score || 0)) match = { p, score };
  }
  return match;
}
function showSimilar() {
  clearTimeout(similarityTimer);
  configureCapture();
  const match = similarPrompt();
  $("#similarNotice").hidden = !match;
  if (match) {
    $("#similarText").textContent = (match.exact ? "Already saved as “" : "Similar to “") + match.p.title + "”";
    $("#openSimilar").dataset.id = match.p.id;
    $("#captureSave").textContent = "Save another copy";
  } else {
    $("#similarText").textContent = "";
    delete $("#openSimilar").dataset.id;
  }
}
let similarityTimer;
els.captureContent.addEventListener("input", () => {
  $("#similarNotice").hidden = true;
  clearTimeout(similarityTimer);
  if ($("#captureType").value !== "private") similarityTimer = setTimeout(showSimilar, 180);
});
$("#captureType").addEventListener("change", showSimilar);
$("#openSimilar").addEventListener("click", () => {
  captureAction = "open";
  els.captureDialog.close();
  openLibraryItem($("#openSimilar").dataset.id);
});
function createPrompt() {
  if (!state.loaded) return;
  if (!els.captureTitle.value && !els.captureContent.value) $("#captureType").value = state.view === "commands" && state.mode === "library" ? "command" : "prompt";
  captureAction = "";
  showSimilar();
  els.captureDialog.showModal();
  els.captureTitle.focus();
}
function capturePrompt(event) {
  event.preventDefault();
  const title = els.captureTitle.value.trim();
  const command = $("#captureType").value === "command";
  const privatePrompt = $("#captureType").value === "private";
  const content = command || privatePrompt ? els.captureContent.value : els.captureContent.value.trim();
  if (!title || !content.trim()) { showToast(command ? "Add a name and command first." : "Add a title and prompt first."); return; }
  if ($("#similarNotice").hidden && similarPrompt()) { showSimilar(); return; }
  captureAction = privatePrompt ? "private" : "save";
  const color = $("#captureColorBtn").value;
  els.captureDialog.close();
  els.captureForm.reset();
  if (privatePrompt) {
    if (captured) $("#vaultDialog").addEventListener("close", closeCaptureWindow, { once: true });
    vault.capture({ title, content, ...colorField(color) }, { closeOnFinish: captured });
    return;
  }
  addLibraryItem(title, content, command, color);
}

function addLibraryItem(title, content, command, color) {
  const now = nowIso();
  const prompt = { id: uid(), title, content, ...colorField(color), collection: command ? commandCollection : "General", tags: [], notes: "", favorite: false, createdAt: now, updatedAt: now, lastUsedAt: "", useCount: 0, versions: [], deletedAt: "" };
  state.prompts.unshift(prompt);
  state.selectedId = prompt.id;
  state.mode = "library";
  state.editing = false;
  state.variables = Object.create(null);
  localStorage.setItem("promptKeeper.selectedId", prompt.id);
  localStorage.setItem("promptKeeper.mode", "library");
  resetFilters({ view: command ? "commands" : "all" });
  scheduleSave();
  showMobileDetail();
  (els.variableFields.querySelector("[data-var]") || els.copyPromptBtn).focus();
  showToast(command ? "Command saved" : "Prompt created");
}

function importSuggestion(id = state.selectedSuggestionId) {
  const suggestion = state.suggestions.find((item) => item.id === id);
  if (!suggestion) return;

  const existing = savedSuggestion(suggestion);
  if (existing) {
    state.mode = "library";
    state.editing = false;
    state.selectedId = existing.id;
    state.variables = Object.create(null);
    localStorage.setItem("promptKeeper.mode", state.mode);
    localStorage.setItem("promptKeeper.selectedId", state.selectedId);
    resetFilters();
    showMobileDetail();
    showToast("Already in library");
    return;
  }

  const now = nowIso();
  const prompt = {
    id: uid(),
    title: suggestion.title,
    content: suggestion.content,
    collection: cleanCollection(suggestion.collection),
    tags: suggestion.tags,
    notes: suggestion.why || "",
    favorite: false,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: "",
    useCount: 0,
    versions: [],
  };

  state.prompts.unshift(prompt);
  state.mode = "library";
  state.editing = false;
  state.view = isCommand(prompt) ? "commands" : "all";
  state.search = "";
  els.searchInput.value = "";
  state.selectedTags.clear();
  state.selectedCollection = "";
  state.selectedColor = null;
  state.selectedId = prompt.id;
  state.variables = Object.create(null);
  localStorage.setItem("promptKeeper.mode", state.mode);
  localStorage.setItem("promptKeeper.selectedId", state.selectedId);
  localStorage.removeItem("promptKeeper.selectedCollection");
  render();
  scheduleSave();
  showToast("Added to library");
  showMobileDetail();
}

function duplicatePrompt() {
  const prompt = selectedPrompt();
  if (!prompt) return;
  const now = nowIso();
  const copy = {
    ...prompt,
    id: uid(),
    shortcut: "", pinned: false,
    title: `${prompt.title.slice(0, 175)} copy`,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: "",
    useCount: 0,
    versions: [],
  };
  const index = state.prompts.findIndex((item) => item.id === prompt.id);
  state.prompts.splice(index + 1, 0, copy);
  state.selectedId = copy.id;
  state.editing = true;
  els.promptMenu.open = false;
  state.variables = Object.create(null);
  localStorage.setItem("promptKeeper.selectedId", state.selectedId);
  render();
  scheduleSave();
}

function deletePrompt() {
  const prompt = selectedPrompt();
  if (!prompt || prompt.deletedAt) return;
  updatePrompt(prompt.id, { deletedAt: nowIso() });
  els.promptMenu.open = false;
  state.selectedId = filterPrompts()[0]?.id || "";
  state.editing = false;
  state.variables = Object.create(null);
  render();
  scheduleSave();
  showToast("Moved to Trash", () => {
    updatePrompt(prompt.id, { deletedAt: "" });
    state.selectedId = prompt.id;
    resetFilters();
    scheduleSave();
  });
}
function restoreDeletedPrompt() {
  const prompt = selectedPrompt();
  if (!prompt?.deletedAt) return;
  updatePrompt(prompt.id, { deletedAt: "" });
  state.editing = false;
  resetFilters();
  scheduleSave();
  showToast("Prompt restored");
}

function fallbackCopyText(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(area);
  if (!copied) throw new Error("Copy failed");
}

async function copyText(text, label, clearPrivate = false) {
  try {
    if (window.webkit?.messageHandlers?.promptKeeper) {
      await new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timeout = setTimeout(() => { window.removeEventListener("promptKeeperCopy", acknowledge); reject(new Error("Clipboard acknowledgement timed out")); }, 3000);
        function acknowledge(event) {
          if (event.detail?.requestId !== requestId) return;
          clearTimeout(timeout); window.removeEventListener("promptKeeperCopy", acknowledge);
          event.detail.ok ? resolve() : reject(new Error("Clipboard unavailable"));
        }
        window.addEventListener("promptKeeperCopy", acknowledge);
        nativeMessage({ type: "copy", text, requestId, clearPrivate });
      });
    } else {
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else fallbackCopyText(text);
      } catch { fallbackCopyText(text); }
    }
  } catch {
    showToast("Copy failed. Clipboard access is unavailable.");
    return false;
  }
  showToast(`${label} copied`);
  return true;
}

function showCopyFeedback(id) {
  if (state.selectedId !== id) return;
  els.copyPromptBtn.innerHTML = `${icon("check")}<span>Copied</span>`;
  els.copyPromptBtn.classList.add("copied");
  hydrateIcons();
  clearTimeout(showCopyFeedback.timer);
  showCopyFeedback.timer = setTimeout(() => { if (state.selectedId === id) refreshUsePreview(); }, 1800);
}

async function copyPromptById(id) {
  const prompt = state.prompts.find((item) => item.id === id && !item.deletedAt);
  if (!prompt) return;
  if (state.selectedId !== id) state.variables = Object.create(null);
  state.selectedId = id;
  state.editing = false;
  render();
  showMobileDetail();
  els.useView.scrollIntoView({ behavior: "smooth", block: "start" });
  if (itemVariables(prompt).length) els.variableFields.querySelector("[data-var]")?.focus();
  else if (prompt.content.trim() && await checkCurrent(prompt) && await copyText(prompt.content, isCommand(prompt) ? "Command" : "Prompt")) markPromptUsed(id);
}

function downloadStore(prompts = state.prompts) {
  return downloadJson({ version: 2, prompts }, "prompt-keeper");
}

function downloadJson(data, prefix) {
  return downloadFile(JSON.stringify(data, null, 2), prefix, "json");
}

async function downloadFile(text, prefix, extension) {
  const date = new Date();
  const localDate = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  const filename = `${prefix}-${localDate}.${extension}`;
  if (window.webkit?.messageHandlers?.promptKeeper) {
    return new Promise(resolve => {
      const requestId = crypto.randomUUID();
      function acknowledge(event) {
        if (event.detail?.requestId !== requestId) return;
        window.removeEventListener("promptKeeperExport", acknowledge);
        resolve(event.detail.status);
      }
      window.addEventListener("promptKeeperExport", acknowledge);
      nativeMessage({ type: "export", text, filename, requestId });
    });
  }
  const blob = new Blob([text], {
    type: extension === "json" ? "application/json" : "application/octet-stream",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
  return "saved";
}

const JSON_IMPORT_LIMIT = 5_000_000;
const exportDialog = $("#largeExportDialog"), exportForm = $("#largeExportForm");
let largeExport = null;

async function exportStore() {
  const text = JSON.stringify({ version: 2, prompts: state.prompts }, null, 2);
  const size = new Blob([text]).size;
  if (size > JSON_IMPORT_LIMIT) {
    largeExport = { text, revision: state.serverRevision };
    const fileSize = size < 5_050_000 ? `${size.toLocaleString()} bytes` : `${(size / 1_000_000).toFixed(1)} MB`;
    $("#largeExportSize").textContent = `This export (${fileSize}) exceeds the 5 MB JSON import limit. An encrypted backup lets you restore all regular prompts and their history.`;
    $("#largeExportStatus").hidden = true;
    exportDialog.showModal();
    $("#exportPassword").focus();
    return;
  }
  const status = await downloadFile(text, "prompt-keeper", "json");
  if (status === "saved") showToast("Library exported");
  else if (status === "failed") showToast("Export failed. Your library is unchanged.");
}

function maskExportPasswords(show) {
  $("#exportPassword").type = $("#exportConfirm").type = show ? "text" : "password";
}
$("#exportShowPassword").onchange = event => maskExportPasswords(event.target.checked);
$("#largeExportClose").onclick = () => exportDialog.close();
exportDialog.addEventListener("close", () => {
  largeExport = null;
  exportForm.reset();
  maskExportPasswords(false);
  for (const control of exportForm.elements) control.disabled = false;
});
exportForm.onsubmit = event => { event.preventDefault(); void saveLargeExport(true); };
$("#exportRaw").onclick = () => saveLargeExport(false);
async function saveLargeExport(encrypted) {
  const item = largeExport;
  const status = $("#largeExportStatus");
  const password = $("#exportPassword").value;
  status.hidden = false;
  if (encrypted && password !== $("#exportConfirm").value) {
    status.textContent = "Passwords don’t match.";
    $("#exportConfirm").focus();
    return;
  }
  if (encrypted && (state.saveInFlight || state.saveRevision !== state.savedRevision)) {
    status.textContent = "Finish saving your changes before making an encrypted backup.";
    return;
  }
  for (const control of exportForm.elements) control.disabled = control.id !== "largeExportClose";
  status.textContent = encrypted ? "Encrypting your backup…" : "Preparing JSON…";
  try {
    let text = item.text;
    if (encrypted) {
      const response = await fetch("/api/portable", { method:"POST", headers:requestHeaders(),
        body:JSON.stringify({ action:"export", password, revision:item.revision }) });
      const result = await response.json();
      if (!response.ok || typeof result.archive !== "string") throw new Error(result.error || "Couldn't create this backup.");
      if (largeExport !== item || !exportDialog.open) return;
      text = result.archive;
    }
    const saved = await downloadFile(text, "prompt-keeper", encrypted ? "pkbackup" : "json");
    if (largeExport !== item) return;
    if (saved === "failed") throw new Error("Couldn’t save the file. Check the destination and retry.");
    if (saved === "cancelled") { status.hidden = true; return; }
    exportDialog.close();
    els.settingsDialog.close();
    showToast(encrypted ? "Encrypted backup exported" : "Library exported as JSON");
  } catch (error) {
    if (largeExport === item) status.textContent = error.message;
  } finally {
    if (largeExport === item) for (const control of exportForm.elements) control.disabled = false;
  }
}

async function importStore(file) {
  if (file.size > JSON_IMPORT_LIMIT) { showToast("JSON import supports up to 5 MB. For a larger library, use an encrypted backup."); return; }
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    showToast("That file isn't valid JSON. Your library wasn't changed.");
    return;
  }
  const prompts = Array.isArray(parsed?.prompts) ? parsed.prompts : Array.isArray(parsed) ? parsed : null;
  if (!prompts || prompts.length > 5000 || prompts.some((p) => !p || typeof p !== "object" || Array.isArray(p) || typeof p.content !== "string" || (p.title !== undefined && typeof p.title !== "string"))) {
    showToast("Import needs a prompt array");
    return;
  }
  if (prompts.some((p) => p.content.length > 200000 || (p.title?.length || 0) > 180 || (p.notes?.length || 0) > 20000)) {
    showToast("An imported prompt exceeds the size limits. Nothing was changed.");
    return;
  }
  const imported = prompts.filter((prompt) => prompt && typeof prompt === "object").map((prompt) => ({
    id: uid(),
    deletedAt: cleanString(prompt.deletedAt),
    title: cleanString(prompt.title, "Untitled prompt").trim().slice(0, 180) || "Untitled prompt",
    content: cleanString(prompt.content).slice(0, 200000),
    collection: cleanCollection(prompt.collection),
    tags: cleanTags(prompt.tags || []),
    ...(prompt.kind === "command" ? {kind: "command"} : {}),
    notes: cleanString(prompt.notes).slice(0, 20000),
    favorite: Boolean(prompt.favorite),
    ...colorField(prompt.color),
    pinned: Boolean(prompt.pinned),
    shortcut: typeof prompt.shortcut === "string" && /^\/[a-z0-9_-]{1,32}$/.test(prompt.shortcut) ? prompt.shortcut : "",
    createdAt: prompt.createdAt || nowIso(),
    updatedAt: cleanString(prompt.updatedAt, nowIso()),
    lastUsedAt: prompt.lastUsedAt || "",
    useCount: Number.isFinite(Number(prompt.useCount)) ? Math.max(0, Number(prompt.useCount)) : 0,
    versions: Array.isArray(prompt.versions) ? prompt.versions.filter((v) => v && typeof v === "object").map((v) => ({ id: uid(), label: cleanString(v.label, "Imported version").slice(0, 120), title: cleanString(v.title, "Untitled prompt").slice(0, 180), content: cleanString(v.content).slice(0, 200000), notes: cleanString(v.notes).slice(0, 20000), collection: cleanCollection(v.collection), tags: cleanTags(v.tags || []), createdAt: cleanString(v.createdAt), updatedAt: cleanString(v.updatedAt) })) : [],
  }));
  const importKey = p => JSON.stringify([p.title, p.content, Boolean(p.deletedAt), isCommand(p)]);
  const seen = new Set(state.prompts.map(importKey));
  const shortcuts = new Set(state.prompts.map(p => p.shortcut).filter(Boolean));
  const additions = imported.filter((p) => {
    const key = importKey(p);
    if (seen.has(key)) return false;
    seen.add(key);
    if (shortcuts.has(p.shortcut)) p.shortcut = "";
    if (p.shortcut) shortcuts.add(p.shortcut);
    return true;
  });
  if (!additions.length) { showToast("No new prompts. Your library is already up to date."); return; }
  if (state.prompts.length + additions.length > 5000) { showToast("The library can hold up to 5,000 prompts."); return; }
  if (new TextEncoder().encode(JSON.stringify({ changes: additions })).length > 7_500_000) { showToast("This import is too large. Import a smaller file."); return; }
  if (!await confirmAction("Import prompts?", `Add ${additions.length} prompt${additions.length === 1 ? "" : "s"} to your library? Existing prompts will be kept.`, "Import prompts")) return;
  state.prompts.push(...additions);
  state.variables = Object.create(null);
  state.selectedId = additions.find((p) => !p.deletedAt)?.id || state.selectedId;
  state.mode = "library";
  state.editing = false;
  resetFilters();
  scheduleSave();
  showToast(`Added ${countLabel(additions.length, "prompt")}`);
}

function builderValue(element) {
  return cleanString(element?.value).trim();
}

function formatMultilineBlock(value, fallback) {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return fallback;
  return lines.map((line) => (line.startsWith("-") ? line : `- ${line}`)).join("\n");
}

function promptTitleFromGoal(goal) {
  const title = goal
    .replace(/[{}[\]()]/g, "")
    .split(/[.!?\n]/)[0]
    .trim()
    .slice(0, 70);
  if (!title) return "Built prompt";
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function inferTagsFromDraft(draft) {
  const lower = draft.toLowerCase();
  const tags = [];
  if (/\b(code|repo|refactor|test|bug|debug)\b/.test(lower)) tags.push("code");
  if (/\b(debug|bug|root cause|symptom)\b/.test(lower)) tags.push("debugging");
  if (/\b(product|feature|ux|flow|screen|interface)\b/.test(lower)) tags.push("product");
  if (/\b(design|screen|interface|layout)\b/.test(lower)) tags.push("design");
  if (/\b(write|draft|explain|summarize)\b/.test(lower)) tags.push("writing");
  if (/\b(plan|steps|strategy)\b/.test(lower)) tags.push("planning");
  return tags.length ? tags : ["prompting"];
}

function hasPromptSection(content, section) {
  return new RegExp(`(^|\\n)\\s*${section}\\s*:`, "i").test(content);
}

function compactPromptText(value) {
  return cleanString(value)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function asSentence(value) {
  const text = compactPromptText(value).replace(/\s+/g, " ").trim();
  if (!text) return "";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function listBlock(items) {
  return items.map((item) => `- ${item}`).join("\n");
}

function optimizerProfile(prompt) {
  const content = cleanString(prompt?.content).toLowerCase();
  const tags = cleanTags(prompt?.tags || []).join(" ");
  const collection = cleanCollection(prompt?.collection).toLowerCase();
  const haystack = `${content} ${tags} ${collection}`;

  if (/\b(debug|bug|root cause|symptom|error|failing|regression)\b/.test(haystack)) {
    return {
      role: "You are a senior debugging partner.",
      context: "Treat this as a debugging task in the current project or system.",
      constraints: ["Find the root cause before proposing a patch.", "Name the failing path, state transition, and smallest regression test.", "Do not invent logs, files, or behavior that the user did not provide."],
      returns: ["Most likely cause with evidence.", "Focused fix plan.", "Verification steps and regression test."],
    };
  }

  if (/\b(code|repo|refactor|test|file|path|function|component|api|cli)\b/.test(haystack)) {
    return {
      role: "You are a senior software engineer.",
      context: "Use the current repository, file paths, code snippets, and command output as source material.",
      constraints: ["Prefer the smallest behavior-preserving change.", "Name assumptions, risks, and files that matter.", "Do not invent APIs, dependencies, or test results."],
      returns: ["Recommendation first.", "Exact files, commands, or patches when useful.", "Test and verification plan."],
    };
  }

  if (/\b(product|ux|design|screen|interface|flow|user|feature)\b/.test(haystack)) {
    return {
      role: "You are a blunt senior product designer.",
      context: "Evaluate the screen, feature, user flow, and target user from the provided context.",
      constraints: ["Rank issues by user damage, not personal taste.", "Prefer concrete interface changes over abstract advice.", "Call out assumptions when user behavior is unknown."],
      returns: ["Top problems in priority order.", "Specific UI or workflow changes.", "Expected user impact and tradeoffs."],
    };
  }

  if (/\b(write|draft|copy|email|summarize|explain|story|post|doc)\b/.test(haystack)) {
    return {
      role: "You are a precise editor and writing partner.",
      context: "Use the audience, channel, source text, and desired outcome from the user.",
      constraints: ["Keep the final text direct and useful.", "Preserve factual claims and mark uncertain assumptions.", "Avoid filler, hype, and generic phrasing."],
      returns: ["Final draft.", "Short rationale for important choices.", "Optional tighter alternative when helpful."],
    };
  }

  return {
    role: "You are an expert assistant for the user's task.",
    context: "Use the user-provided context, variables, files, and prior messages as source material.",
    constraints: ["Be specific, concise, and actionable.", "State assumptions and risks when they affect the answer.", "Do not invent facts, sources, files, or outcomes."],
    returns: ["Start with the answer or recommendation.", "Give exact next steps or artifacts when useful.", "End with a short verification or follow-up checklist."],
  };
}

function optimizerBriefItems(prompt) {
  const content = compactPromptText(prompt?.content);
  if (!content) return ["needs prompt"];
  const items = [];
  if (!hasPromptSection(content, "Role")) items.push("role");
  if (!hasPromptSection(content, "Goal")) items.push("goal");
  if (!hasPromptSection(content, "Context")) items.push("context");
  if (!hasPromptSection(content, "Constraints")) items.push("guardrails");
  if (!hasPromptSection(content, "Return")) items.push("output");
  if (!hasPromptSection(content, "Quality bar")) items.push("quality bar");
  return items.length ? items : ["optimized"];
}

function renderOptimizerBrief(prompt) {
  const items = optimizerBriefItems(prompt);
  els.optimizerBrief.innerHTML = items
    .map((item) => `<span class="optimizer-chip ${item === "optimized" ? "is-good" : ""}">${escapeHtml(item)}</span>`)
    .join("");
}

function improvedPromptContent(prompt) {
  const original = compactPromptText(prompt.content);
  if (!original) return "";

  const profile = optimizerProfile(prompt);
  const variables = extractVariables(original);
  const variableLine = variables.length
    ? `Available variables: ${variables.map((name) => `{{${name}}}`).join(", ")}. Preserve these placeholders unless the user supplies values.`
    : "If a missing input is required, ask one concise clarifying question; otherwise proceed with stated assumptions.";
  const goal = hasPromptSection(original, "Goal") ? original : asSentence(original);

  return [
    `Role:\n${profile.role}`,
    `Goal:\n${goal}`,
    `Context:\n${listBlock([profile.context, variableLine])}`,
    `Constraints:\n${listBlock(profile.constraints)}`,
    `Return:\n${listBlock(profile.returns)}`,
    "Quality bar:\n- Optimize for correctness, usefulness, and low ambiguity.\n- Separate known facts from assumptions.\n- Keep the answer skimmable and directly usable.",
  ].join("\n\n");
}

function improveSelectedPrompt() {
  const prompt = selectedPrompt();
  if (!prompt) return;
  if (optimizerBriefItems(prompt).includes("optimized")) { showToast("This prompt already has a complete structure."); return; }
  const nextContent = improvedPromptContent(prompt);
  if (!nextContent) {
    showToast("Add a prompt first");
    return;
  }
  if (compactPromptText(prompt.content) === compactPromptText(nextContent)) {
    showToast("Prompt already improved");
    return;
  }

  previewRewrite(nextContent, "Review refinement", "Before refinement", promptTitleFromGoal(prompt.content));
}

function previewRewrite(content, title, historyLabel, suggestedTitle) {
  const prompt = selectedPrompt();
  if (!prompt || prompt.deletedAt) return;
  state.pendingReview = { id: prompt.id, original: prompt.content, content, historyLabel, suggestedTitle };
  els.reviewHeading.textContent = title;
  els.reviewPreview.textContent = content;
  els.reviewDialog.showModal();
}

function applyRewrite() {
  const pending = state.pendingReview;
  const prompt = selectedPrompt();
  if (!pending || prompt?.id !== pending.id || prompt.content !== pending.original) {
    showToast("The prompt changed. Open a fresh preview.");
    els.reviewDialog.close();
    return;
  }
  savePromptVersion(pending.historyLabel, { quiet: true });
  updatePrompt(prompt.id, {
    content: pending.content,
    title: /^untitled prompt$/i.test(prompt.title) ? pending.suggestedTitle || prompt.title : prompt.title,
    tags: prompt.tags.length ? prompt.tags : inferTagsFromDraft(pending.content),
  });
  state.pendingReview = null;
  state.editing = true;
  state.variables = Object.create(null);
  els.reviewDialog.close();
  render();
  scheduleSave();
  showToast("Changes applied. Original kept in history.");
}

function buildPromptDraft() {
  const goal = builderValue(els.builderGoal);
  const context = builderValue(els.builderContext);
  const constraints = builderValue(els.builderConstraints);
  const output = builderValue(els.builderOutput);
  const tone = builderValue(els.builderTone);
  const variables = cleanVariableNames(els.builderVars.value);

  if (!goal) {
    showToast("Builder needs a goal");
    return "";
  }

  const variableLine = variables.length ? `\n\nVariables available: ${variables.map((name) => `{{${name}}}`).join(", ")}.` : "";
  const toneLine = tone ? `\n\nTone: ${tone}.` : "";
  return [
    `Goal: ${goal}`,
    `Context:\n${context || "Use the available project context and ask no unnecessary setup questions."}`,
    `Constraints:\n${formatMultilineBlock(constraints, "- Be specific.\n- Name assumptions and risks.\n- Do not invent facts.")}`,
    `Return:\n${formatMultilineBlock(output, "- A concise, actionable answer.\n- Exact next steps or artifacts where useful.")}`,
  ].join("\n\n") + variableLine + toneLine;
}

function applyBuilderDraft() {
  const prompt = selectedPrompt();
  if (!prompt) return;
  const draft = buildPromptDraft();
  if (!draft) return;
  previewRewrite(draft, "Review builder draft", "Before builder draft", promptTitleFromGoal(builderValue(els.builderGoal)));
}

function clearBuilder() {
  for (const element of [els.builderGoal, els.builderContext, els.builderConstraints, els.builderOutput, els.builderTone, els.builderVars]) {
    element.value = "";
  }
}

async function runSelectedTool() {
  if (state.running) return;
  if (!readyToUse()) return;
  const prompt = selectedPrompt();
  if (!prompt) return;
  const body = renderedPrompt();
  if (!body.trim()) {
    showToast("Prompt is empty");
    return;
  }
  const tool = state.runTool;
  const cwd = state.cwd;
  if (!await confirmAction(`Run with ${tool === "codex-exec" ? "Codex" : "Claude"}?`, `This sends your prompt to your local CLI account and may use paid provider credits. The CLI will run in:\n${cwd || state.meta.defaultCwd}`, "Run prompt")) return;
  if (!await checkCurrent(prompt) || state.running || body !== renderedPrompt()) return;
  state.running = true;
  state.runResults.set(prompt.id, "Running...");
  els.runBtn.disabled = true;
  els.runOutput.hidden = false;
  els.runOutput.textContent = "Running...";
  try {
    const response = await fetch("/api/run", {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({ tool, prompt: body, cwd }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Run failed");
    const header = [
      `exit ${result.exitCode}`,
      `${Math.round((result.durationMs || 0) / 1000)}s`,
      result.timedOut ? "timed out" : "",
      result.truncated ? "output limit reached" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    els.runOutput.textContent = [
      header,
      result.stdout ? `\nSTDOUT\n${result.stdout}` : "",
      result.stderr ? `\nSTDERR\n${result.stderr}` : "",
      result.error ? `\nERROR\n${result.error}` : "",
    ].join("\n");
    state.runResults.set(prompt.id, els.runOutput.textContent);
    if (result.exitCode === 0) markPromptUsed(prompt.id);
  } catch (error) {
    els.runOutput.textContent = error instanceof Error ? error.message : "Run failed";
    state.runResults.set(prompt.id, els.runOutput.textContent);
  } finally {
    state.running = false;
    const current = selectedPrompt();
    els.runOutput.hidden = !current || !state.runResults.has(current.id);
    els.runOutput.textContent = current ? state.runResults.get(current.id) || "" : "";
    els.runBtn.disabled = !(state.runTool === "codex-exec" ? state.meta.tools?.codexExec : state.meta.tools?.claudePrint);
  }
}

els.editToggleBtn.addEventListener("click", () => setEditing(true));
els.useModeBtn.addEventListener("click", () => setEditing(false));
$(".view-tabs").addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const edit = event.key === "End" || event.key === "ArrowRight";
  setEditing(edit);
  (edit ? els.editToggleBtn : els.useModeBtn).focus();
});
els.backToLibraryBtn.addEventListener("click", () => {
  document.body.classList.remove("mobile-detail");
  (els.promptList.querySelector(".active .card-select") || els.searchInput).focus();
});
$("#mobileFiltersBtn").addEventListener("click", (event) => {
  const open = $(".tag-panel").classList.toggle("mobile-filters-open");
  event.currentTarget.setAttribute("aria-expanded", String(open));
});
els.emptyNewBtn.addEventListener("click", createPrompt);
els.settingsBtn.addEventListener("click", () => {
  $("#quitDesktop").hidden = !state.meta.canQuit;
  void preferences.refresh();
  void phone.refresh();
  els.settingsLibraryCount.textContent = `${countLabel(state.prompts.length, "item")}, including Trash. Set up encrypted folder backups here.`;
  els.settingsTools.textContent = [state.meta.tools?.codexExec ? "Codex available" : "Codex not found", state.meta.tools?.claudePrint ? "Claude available" : "Claude not found"].join(" / ");
  els.settingsDialog.showModal();
});
$("#quitDesktop").addEventListener("click", async () => {
  if (!await confirmAction("Quit Prompt Keeper?", "This closes the local server for all open windows.", "Quit")) return;
  if (state.saveInFlight || state.saveRevision !== state.savedRevision) { showToast("Wait for your changes to save."); return; }
  try {
    const response = await fetch("/api/quit", { method: "POST", headers: requestHeaders(), body: "{}" });
    if (!response.ok) throw new Error();
    document.body.textContent = "Prompt Keeper is closed. You can close this tab.";
  } catch { showToast("Could not quit. Wait for any running task and try again."); }
});
function openChatSetup() {
  const prompt = state.mode === "library" ? selectedPrompt() : null;
  $("#chatHandoff").hidden = !prompt?.content.trim() || Boolean(prompt.deletedAt) || isCommand(prompt);
  $("#chatHandoffStatus").textContent = "";
  $("#chatOpenLink").hidden = true;
  $("#extensionInstall").open = false;
  $("#chatShortcut").textContent = state.meta.platform === "darwin" ? "Option+Shift+P" : "Alt+Shift+P";
  $("#chatTryPrompt").textContent = prompt && !prompt.deletedAt && !isCommand(prompt) ? `Find “${prompt.title}”${itemVariables(prompt).length ? " and fill its inputs" : ""}.` : "Choose a saved prompt.";
  $("#connectStatus").textContent = "";
  $("#chatDialog").showModal();
}
const chatSites = { ChatGPT: "https://chatgpt.com/", Claude: "https://claude.ai/new", Gemini: "https://gemini.google.com/app", Grok: "https://grok.com/" };
$("#chatProvider").addEventListener("change", () => { $("#chatOpenLink").hidden = true; $("#chatHandoffStatus").textContent = ""; });
$("#copyOpenChat").addEventListener("click", async () => {
  if (missingVariables().length) {
    $("#chatDialog").close(); els.settingsDialog.close(); readyToUse(); return;
  }
  const prompt = selectedPrompt(), provider = $("#chatProvider").value, url = chatSites[provider];
  if (!prompt || !url || isCommand(prompt) || !await checkCurrent(prompt) || provider !== $("#chatProvider").value || !readyToUse()) return;
  const copied = await copyText(renderedPrompt(), "Prompt");
  if (!copied) { $("#chatHandoffStatus").textContent = "Clipboard unavailable. Select the prompt preview and copy it."; return; }
  markPromptUsed(prompt.id);
  const link = $("#chatOpenLink");
  link.textContent = "Open " + provider; link.href = url; link.hidden = false;
  $("#chatHandoffStatus").textContent = "Copied. Paste into " + provider + " when you’re ready.";
  if (window.webkit?.messageHandlers?.promptKeeper) nativeMessage({ type: "openChat", provider });
  else link.click();
});
$("#useInChat").addEventListener("click", openChatSetup);
$("#chatSettings").addEventListener("click", openChatSetup);
$("#chatClose").addEventListener("click", () => $("#chatDialog").close());
$("#copyMcpConfig").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/mcp-config");
    if (!response.ok) throw new Error();
    const copied = await copyText(JSON.stringify(await response.json(), null, 2), "MCP config");
    $("#connectStatus").textContent = copied ? "Copied. Add this server to your agent’s MCP configuration." : "Could not copy the configuration.";
  } catch { $("#connectStatus").textContent = "Could not load the configuration. Try again."; }
});
if (window.webkit?.messageHandlers?.promptKeeper) {
  $("#showExtension").hidden = false;
  $("#showExtension").addEventListener("click", () => nativeMessage({ type: "showExtension" }));
}
$("#browserCodeBtn").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/access/code", { method: "POST", headers: { "Content-Type": "application/json" } });
    if (!response.ok) throw new Error();
    $("#issuedBrowserCode").value = (await response.json()).code;
    $("#browserCodePanel").hidden = false;
    $("#issuedBrowserCode").focus(); $("#issuedBrowserCode").select();
  } catch { showToast("Couldn’t create a browser code. Try again."); }
});
els.settingsDialog.addEventListener("close", () => { $("#browserCodePanel").hidden = true; $("#issuedBrowserCode").value = ""; });
$("#forgetBrowsersBtn").addEventListener("click", async () => {
  if (!await confirmAction("Forget connected browsers?", "Every browser profile on this computer will need a new code. You can reconnect by opening the app.", "Forget browsers")) return;
  try {
    const response = await fetch("/api/access/forget", { method: "POST", headers: requestHeaders(), body: "{}" });
    if (!response.ok) throw new Error();
    els.settingsDialog.close();
    if (window.promptKeeperNativeAccess) showToast("Connected browsers forgotten.");
    else location.reload();
  } catch { showToast("Couldn’t forget connected browsers. Try again."); }
});
els.settingsCloseBtn.addEventListener("click", () => els.settingsDialog.close());
$("#quickLaunchBtn").addEventListener("click", openLauncher);
$("#launcherCloseBtn").addEventListener("click", closeLauncher);
$("#launcherLibraryBtn").addEventListener("click", () => {
  if (LAUNCHER_MODE && window.webkit?.messageHandlers?.promptKeeper) nativeMessage({ type: "openLibrary", promptId: state.launcherId });
  else if (LAUNCHER_MODE) location.href = state.launcherId ? "/?prompt=" + encodeURIComponent(state.launcherId) : "/";
  else { $("#launcherDialog").close(); openLibraryItem(state.launcherId); }
});
$("#launcherSearch").addEventListener("input", () => { state.launcherIndex = 0; renderLauncherResults(); });
$("#launcherSearch").addEventListener("keydown", event => {
  if (event.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
  const options = $("#launcherResults").children;
  const current = options[state.launcherIndex];
  if (!current && event.key !== "ArrowDown") return;
  event.preventDefault();
  if (event.key === "Enter") {
    selectLauncherPrompt(current.dataset.launcherId);
    return;
  }
  const step = event.key === "ArrowDown" ? 1 : -1;
  const next = options[state.launcherIndex + step];
  if (!next) return;
  state.launcherIndex += step;
  current?.setAttribute("aria-selected", "false");
  next.setAttribute("aria-selected", "true");
  event.currentTarget.setAttribute("aria-activedescendant", next.id);
  next.scrollIntoView({ block: "nearest" });
});
$("#launcherResults").addEventListener("click", event => { const result = event.target.closest("[data-launcher-id]"); if (result) selectLauncherPrompt(result.dataset.launcherId); });
$("#launcherBackBtn").addEventListener("click", () => { state.launcherId = ""; $("#launcherSearchView").hidden = false; $("#launcherPromptView").hidden = true; renderLauncherResults(); $("#launcherSearch").focus(); });
$("#launcherVariables").addEventListener("input", event => { if (event.target.dataset.launcherVar) { state.launcherValues[event.target.dataset.launcherVar] = event.target.value; updateLauncherPreview(); } });
$("#launcherCopyBtn").addEventListener("click", copyLauncherPrompt);
$("#launcherInsertBtn").addEventListener("click", insertLauncherPrompt);
if (INSERT_MODE) {
  document.addEventListener("promptKeeperInsertReady", () => {
    $("#launcherInsertBtn").hidden = false;
    $("#launcherCopyBtn").classList.remove("primary");
    $("#launcherLibraryBtn").hidden = true;
    updateLauncherPreview();
  }, { once: true });
  document.dispatchEvent(new Event("promptKeeperCheckInsert"));
}
$("#launcherDialog").addEventListener("cancel", event => { if (LAUNCHER_MODE) { event.preventDefault(); closeLauncher(); } });
$("#launcherDialog").addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    // A slow extension handshake must never turn Insert into a clipboard write.
    if (INSERT_MODE) void insertLauncherPrompt();
    else void copyLauncherPrompt();
  }
});
window.addEventListener("promptKeeperLauncherShown", () => {
  if (!state.loaded) return;
  if (!$("#launcherDialog").open) openLauncher();
  else { $("#launcherBackBtn").click(); void refreshLibrary("launcher"); }
});
window.addEventListener("focus", () => {
  if ($("#launcherDialog").open) {
    if (!state.launcherId) $("#launcherSearch").focus();
    void refreshLibrary("launcher");
  } else if (idleLibrary()) void refreshLibrary("idle");
});
window.addEventListener("promptKeeperLibraryShown", async event => {
  if (state.saveRevision !== state.savedRevision || state.saveInFlight || $("dialog[open]")) return;
  if (!await refreshLibrary("handoff") || $("dialog[open]")) return;
  const id = event.detail?.promptId;
  if (!openLibraryItem(id)) render();
});
$("#openBackupsBtn").addEventListener("click", () => void openBackups());
$("#backupsCloseBtn").addEventListener("click", () => { if (!state.backupBusy) $("#backupsDialog").close(); });
$("#refreshBackupsBtn").addEventListener("click", () => void openBackups());
$("#backupReviewBackBtn").addEventListener("click", () => { if (!state.backupBusy) void openBackups(); });
$("#backupsDialog").addEventListener("cancel", event => { if (state.backupBusy) event.preventDefault(); });
$("#backupsList").addEventListener("click", event => { const button = event.target.closest("[data-review-backup]"); if (button) void reviewBackup(button.dataset.reviewBackup); });
$("#restoreBackupBtn").addEventListener("click", () => restoreBackup());
$("#restoreHistoryBtn").addEventListener("click", () => restoreBackup(true));
$("#backupNowBtn").addEventListener("click", async () => {
  if (state.backupBusy) return;
  if (state.saveRevision !== state.savedRevision || state.saveInFlight) { $("#backupsStatus").textContent = "Finish saving your changes before backing up."; return; }
  state.backupBusy = true; $("#backupNowBtn").disabled = true;
  try {
    const response = await fetch("/api/backups", { method: "POST", headers: requestHeaders({ "If-Match": state.backupRevision }), body: "{}" });
    const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Backup failed.");
    state.backupBusy = false; await openBackups(); showToast("Backup saved");
  } catch (error) { $("#backupsStatus").textContent = error.message; }
  finally { state.backupBusy = false; $("#backupNowBtn").disabled = false; }
});
els.confirmCancelBtn.addEventListener("click", () => finishConfirmation(false));
els.confirmAcceptBtn.addEventListener("click", () => finishConfirmation(true));
els.confirmDialog.addEventListener("cancel", event => { event.preventDefault(); finishConfirmation(false); });
els.reviewCancelBtn.addEventListener("click", () => els.reviewDialog.close());
els.reviewDialog.addEventListener("close", () => { state.pendingReview = null; });
els.reviewApplyBtn.addEventListener("click", applyRewrite);
els.downloadDraftBtn.addEventListener("click", () => downloadStore(state.recoveryDraft?.prompts || state.prompts));
els.recoverDraftBtn.addEventListener("click", async () => {
  const draft = state.recoveryDraft;
  if (!draft || state.saveInFlight) return;
  try {
    const response = await fetch("/api/state");
    if (!response.ok) throw new Error("Could not load the latest library.");
    const latest = await response.json();
    const merged = mergePrompts(draft.basePrompts, draft.prompts, latest.store.prompts);
    const copies = merged.conflicts.map((p) => ({ ...p, shortcut: "", pinned: false, id: uid(), title: `${p.title.slice(0, 168)} (recovered)`, deletedAt: "", updatedAt: nowIso() }));
    state.prompts = [...copies, ...merged.prompts];
    state.basePrompts = latest.store.prompts.slice();
    state.serverRevision = latest.revision;
    setWorkspaceMeta(latest.meta);
    state.selectedId = copies[0]?.id || draft.selectedId || state.selectedId;
    state.recoveryDraft = null;
    state.saveBlocked = false;
    els.recoveryBanner.hidden = true;
    state.mode = "library";
    state.editing = false;
    resetFilters();
    scheduleSave();
    if (draft.key && draft.key !== DRAFT_KEY) localStorage.removeItem(draft.key);
    if (merged.collisions.length) explainCollisions(merged.collisions);
    else showToast(copies.length ? "Both versions kept. Recovered copies added." : "Draft restored");
  } catch (error) { showToast(error.message); }
});
els.reloadStoreBtn.addEventListener("click", async () => {
  if (state.saveInFlight) { showToast("Wait for the current save to finish."); return; }
  if (state.saveRevision !== state.savedRevision && !await confirmAction("Load the latest library?", "Your unsaved edits will remain available as a recovery draft on this device.", "Load latest")) return;
  clearTimeout(state.saveTimer);
  state.saveBlocked = false;
  state.saveRevision = 0;
  state.savedRevision = 0;
  state.recoveryDraft = null;
  els.recoveryBanner.hidden = true;
  await loadStore().catch((error) => showRecovery(error.message));
});
document.addEventListener("click", (event) => { if (!els.promptMenu.contains(event.target)) els.promptMenu.open = false; });
els.restorePromptBtn.addEventListener("click", restoreDeletedPrompt);
els.captureForm.addEventListener("submit", capturePrompt);
els.captureCancelBtn.addEventListener("click", () => els.captureDialog.close());
els.captureDialog.addEventListener("close", () => {
  clearTimeout(similarityTimer);
  if (captured || $("#captureType").value === "private") els.captureForm.reset();
  if (captured && !captureAction) closeCaptureWindow();
});
function dismissPrivateCapture() {
  if (els.captureDialog.open && $("#captureType").value === "private") {
    els.captureDialog.close();
    els.captureForm.reset();
  }
}
window.addEventListener("pagehide", dismissPrivateCapture);
window.addEventListener("promptKeeperLockPrivate", dismissPrivateCapture);

els.retrySaveBtn.addEventListener("click", () => state.loaded ? void saveStore() : void loadStore().catch(showLoadError));
els.resetFiltersBtn.addEventListener("click", () => resetFilters({ view: state.view }));
els.focusBtn.addEventListener("click", () => setFocusMode(!state.focusMode));
els.promptList.addEventListener("click", (event) => {
  const action = event.target.closest("[data-empty-action]")?.dataset.emptyAction;
  if (action === "reset") resetFilters();
  if (action === "clear") { resetFilters({ view: state.view }); els.searchInput.focus(); }
  if (action === "new") createPrompt();
  if (action === "reconnect") importSuggestion("reconnect-desktop-commander");
  if (action === "more") { state.listLimit += 60; renderList(); hydrateIcons(); }
});
window.addEventListener("beforeunload", (event) => {
  if (state.saveRevision === state.savedRevision) return;
  event.preventDefault();
  event.returnValue = "";
});

els.searchInput.addEventListener("input", () => {
  state.editing = false;
  state.listLimit = 60;
  state.search = els.searchInput.value;
  const previous = state.selectedId;
  renderList();
  if (state.mode === "foundry" || state.selectedId !== previous || !els.editView.hidden) renderDetail();
  hydrateIcons();
});

els.sortSelect.addEventListener("change", () => {
  state.sort = els.sortSelect.value;
  localStorage.setItem("promptKeeper.sort", state.sort);
  renderList();
  hydrateIcons();
});

els.newPromptBtn.addEventListener("click", createPrompt);
els.foundryToggleBtn.addEventListener("click", () => {
  state.mode = state.mode === "foundry" ? "library" : "foundry";
  state.editing = false;
  resetFilters();
  if (state.mode === "foundry" && !selectedSuggestion()) {
    state.selectedSuggestionId = filterSuggestions()[0]?.id || state.suggestions[0]?.id || "";
  }
  localStorage.setItem("promptKeeper.mode", state.mode);
  localStorage.setItem("promptKeeper.selectedSuggestionId", state.selectedSuggestionId);
  render();
});
els.duplicateBtn.addEventListener("click", duplicatePrompt);
els.deleteBtn.addEventListener("click", deletePrompt);
els.addSuggestionBtn.addEventListener("click", () => importSuggestion());
els.copySuggestionBtn.addEventListener("click", () => {
  const suggestion = selectedSuggestion();
  if (suggestion) copyText(suggestion.content, "Suggestion");
});

els.favoriteBtn.addEventListener("click", () => {
  const prompt = selectedPrompt();
  if (!prompt) return;
  updatePrompt(prompt.id, { favorite: !prompt.favorite });
  render();
  scheduleSave();
});

function choosePromptColor(button, prompt) {
  if (!prompt || prompt.deletedAt) return;
  const id = prompt.id;
  pickColor(button, prompt.color, color => {
    const current = state.prompts.find(item => item.id === id);
    if (!current || current.deletedAt) return;
    updatePrompt(id, { color: color || undefined });
    // Keep the current prompt and any filled inputs in view after relabeling.
    if (id === state.selectedId) {
      setButtonColor($("#promptColorBtn"), color);
      if (state.selectedColor !== null && color !== state.selectedColor) {
        state.selectedColor = null;
        showToast("Color filter cleared to keep this item in view");
      }
    }
    renderList();
    hydrateIcons();
    scheduleSave();
    if (button.classList.contains("card-color")) {
      const replacement = els.promptList.querySelector(`[data-prompt-id="${CSS.escape(id)}"] .card-color`);
      (replacement || els.searchInput).focus({ preventScroll: true });
    }
  });
}
$("#promptColorBtn").onclick = event => choosePromptColor(event.currentTarget, selectedPrompt());

$("#pinInput").addEventListener("change", event => {
  updatePrompt(state.selectedId, { pinned: event.target.checked });
  scheduleSave();
});
$("#shortcutInput").addEventListener("change", event => {
  const field = event.target, prompt = selectedPrompt();
  const raw = field.value.trim().toLowerCase();
  const shortcut = raw && (raw.startsWith("/") ? raw : "/" + raw);
  if (shortcut && !/^\/[a-z0-9_-]{1,32}$/.test(shortcut)) {
    field.value = prompt.shortcut || "";
    showToast("Use 1–32 letters, numbers, underscores or hyphens.");
    return;
  }
  if (shortcut && state.prompts.some(p => p.id !== prompt.id && p.shortcut === shortcut)) {
    field.value = prompt.shortcut || "";
    showToast("That shortcut is taken. Try a different name.");
    return;
  }
  field.value = shortcut;
  updatePrompt(prompt.id, { shortcut });
  scheduleSave();
});
els.titleInput.addEventListener("input", () => {
  const prompt = selectedPrompt();
  if (!prompt) return;
  updatePrompt(prompt.id, { title: els.titleInput.value });
  els.useTitle.textContent = els.titleInput.value.trim() || "Untitled prompt";
  renderPromptBrief(selectedPrompt());
  renderList();
  hydrateIcons();
  scheduleSave();
});

els.collectionInput.addEventListener("input", () => {
  const prompt = selectedPrompt();
  if (!prompt) return;
  updatePrompt(prompt.id, { collection: els.collectionInput.value });
  renderPromptBrief(selectedPrompt());
  renderFilters();
  renderList();
  hydrateIcons();
  scheduleSave();
});

els.addTagBtn.addEventListener("click", () => {
  addTagsToSelected(els.tagInput.value);
  els.tagInput.focus();
});

els.tagInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === ",") {
    event.preventDefault();
    addTagsToSelected(els.tagInput.value);
  } else if (event.key === "Backspace" && !els.tagInput.value) {
    const prompt = selectedPrompt();
    const lastTag = prompt?.tags?.at(-1);
    if (lastTag) removeTagFromSelected(lastTag);
  }
});

els.tagInput.addEventListener("input", () => {
  if (!els.tagInput.value.includes(",")) return;
  addTagsToSelected(els.tagInput.value);
});

els.tagEditorList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-tag]");
  if (!button) return;
  removeTagFromSelected(button.dataset.removeTag);
});

els.tagSuggestions.addEventListener("click", (event) => {
  const button = event.target.closest("[data-add-tag]");
  if (!button) return;
  addTagsToSelected(button.dataset.addTag);
  els.tagInput.focus();
});

els.contentInput.addEventListener("input", () => {
  const prompt = selectedPrompt();
  if (!prompt) return;
  updatePrompt(prompt.id, { content: els.contentInput.value });
  const updated = selectedPrompt();
  const priorOptions = inputOptions(prompt);
  for (const [key, choices] of Object.entries(inputOptions(updated))) {
    if (!state.variables[key] || state.variables[key] === priorOptions[key]?.[0]) state.variables[key] = choices[0];
  }
  renderPromptBrief(updated);
  renderOptimizerBrief(updated);
  renderVariables(updated);
  refreshUsePreview();
  renderList();
  hydrateIcons();
  scheduleSave();
});

els.notesInput.addEventListener("input", () => {
  const prompt = selectedPrompt();
  if (!prompt) return;
  updatePrompt(prompt.id, { notes: els.notesInput.value });
  renderPromptBrief(selectedPrompt());
  scheduleSave();
});

els.builderDraftBtn.addEventListener("click", applyBuilderDraft);
els.builderClearBtn.addEventListener("click", clearBuilder);
els.improvePromptBtn.addEventListener("click", improveSelectedPrompt);

els.saveVersionBtn.addEventListener("click", () => savePromptVersion());

els.versionList.addEventListener("click", (event) => {
  if (event.target.closest("[data-more-versions]")) { state.historyLimit += 10; renderVersions(selectedPrompt()); hydrateIcons(); return; }
  const button = event.target.closest("[data-compare-version-id]");
  if (!button) return;
  openRevisionComparison(button.dataset.compareVersionId);
});

els.compareCloseBtn.addEventListener("click", () => els.compareDialog.close());
els.compareCancelBtn.addEventListener("click", () => els.compareDialog.close());
els.compareDialog.addEventListener("close", () => { state.comparison = null; });
els.compareRestoreBtn.addEventListener("click", restoreComparedRevision);
els.compareVersionSelect.addEventListener("change", () => {
  if (!state.comparison) return;
  state.comparison.versionId = els.compareVersionSelect.value;
  els.compareNotice.hidden = true;
  renderComparison();
});
els.compareUnchanged.addEventListener("change", renderComparison);

els.variableFields.addEventListener("input", (event) => {
  const target = event.target;
  if (!target.matches("input,select") || !target.dataset.var) return;
  state.variables[target.dataset.var] = target.value;
  refreshUsePreview();
});

els.clearVarsBtn.addEventListener("click", () => {
  state.variables = Object.create(null);
  renderDetail();
  hydrateIcons();
});

els.copyPromptBtn.addEventListener("click", async () => {
  if (!readyToUse()) return;
  const prompt = selectedPrompt();
  if (!await checkCurrent(prompt) || !readyToUse()) return;
  const copied = await copyText(renderedPrompt(), isCommand(prompt) ? "Command" : "Prompt");
  if (copied && prompt) { markPromptUsed(prompt.id); showCopyFeedback(prompt.id); }
});
els.copyCodexBtn.addEventListener("click", async () => {
  if (!readyToUse()) return;
  const prompt = selectedPrompt();
  if (await checkCurrent(prompt) && readyToUse() && await copyText(heredocCommand("codex-exec"), "Codex command")) markPromptUsed(prompt.id);
});
els.copyClaudeBtn.addEventListener("click", async () => {
  if (!readyToUse()) return;
  const prompt = selectedPrompt();
  if (await checkCurrent(prompt) && readyToUse() && await copyText(heredocCommand("claude-print"), "Claude command")) markPromptUsed(prompt.id);
});

els.codexModeBtn.addEventListener("click", () => {
  state.runTool = "codex-exec";
  renderDetail();
  hydrateIcons();
});

els.claudeModeBtn.addEventListener("click", () => {
  state.runTool = "claude-print";
  renderDetail();
  hydrateIcons();
});

els.cwdInput.addEventListener("input", () => {
  state.cwd = els.cwdInput.value;
  localStorage.setItem("promptKeeper.cwd", state.cwd);
  els.commandPreview.textContent = heredocCommand(state.runTool);
});

els.runBtn.addEventListener("click", runSelectedTool);
els.exportBtn.addEventListener("click", exportStore);
els.importBtn.addEventListener("click", () => { els.settingsDialog.close(); els.importFile.click(); });
els.importFile.addEventListener("change", () => {
  const file = els.importFile.files?.[0];
  if (file) importStore(file).catch(() => showToast("Import failed"));
  els.importFile.value = "";
});

els.clearTagsBtn.addEventListener("click", () => {
  state.selectedTags.clear();
  render();
});

els.clearCollectionBtn.addEventListener("click", () => {
  state.selectedCollection = "";
  localStorage.removeItem("promptKeeper.selectedCollection");
  render();
});

els.viewFilters.addEventListener("click", (event) => {
  state.listLimit = 60;
  const button = event.target.closest("[data-view]");
  if (!button) return;
  state.search = "";
  els.searchInput.value = "";
  state.selectedTags.clear();
  state.selectedCollection = "";
  state.selectedColor = null;
  state.editing = false;
  localStorage.removeItem("promptKeeper.selectedCollection");
  if (button.dataset.view === "foundry") {
    state.mode = "foundry";
    if (!selectedSuggestion()) state.selectedSuggestionId = filterSuggestions()[0]?.id || state.suggestions[0]?.id || "";
  } else {
    state.mode = "library";
    state.view = button.dataset.view;
    state.selectedId = filterPrompts()[0]?.id || "";
    state.variables = Object.create(null);
    state.editing = false;
    setFocusMode(false);
  }
  localStorage.setItem("promptKeeper.mode", state.mode);
  document.body.classList.remove("mobile-detail");
  render();
  els.viewFilters.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
});

els.collectionFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-collection]");
  if (!button) return;
  state.editing = false;
  const collection = button.dataset.collection;
  state.selectedCollection = state.selectedCollection === collection ? "" : collection;
  if (state.selectedCollection) localStorage.setItem("promptKeeper.selectedCollection", state.selectedCollection);
  else localStorage.removeItem("promptKeeper.selectedCollection");
  render();
  els.collectionFilters.querySelector(`[data-collection="${CSS.escape(collection)}"]`)?.focus({ preventScroll: true });
});

function setColorFilter(color) {
  state.editing = false;
  state.listLimit = 60;
  state.selectedColor = color === state.selectedColor ? null : color;
  render();
  const target = color === null ? $("#colorFilterGroup > summary") : $(`[data-filter-color="${color}"]`);
  (target?.getClientRects().length ? target : els.searchInput).focus();
}
$("#clearColorBtn").onclick = () => setColorFilter(null);
$("#colorFilters").onclick = event => {
  const button = event.target.closest("[data-filter-color]");
  if (button) setColorFilter(button.dataset.filterColor);
};

els.tagFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tag]");
  if (!button) return;
  state.editing = false;
  const tag = button.dataset.tag;
  if (state.selectedTags.has(tag)) state.selectedTags.delete(tag);
  else state.selectedTags.add(tag);
  render();
  els.tagFilters.querySelector(`[data-tag="${CSS.escape(tag)}"]`)?.focus({ preventScroll: true });
});

els.promptList.addEventListener("click", (event) => {
  const colorButton = event.target.closest(".card-color");
  if (colorButton) {
    const id = colorButton.closest("[data-prompt-id]").dataset.promptId;
    choosePromptColor(colorButton, state.prompts.find(item => item.id === id));
    return;
  }
  const copyPromptButton = event.target.closest("[data-copy-prompt-id]");
  if (copyPromptButton) {
    copyPromptById(copyPromptButton.dataset.copyPromptId).catch((error) => showToast(error.message));
    return;
  }

  const importButton = event.target.closest("[data-import-suggestion-id]");
  if (importButton) {
    importSuggestion(importButton.dataset.importSuggestionId);
    return;
  }

  const suggestionCard = event.target.closest("[data-suggestion-id]");
  if (suggestionCard) {
    state.mode = "foundry";
    state.selectedSuggestionId = suggestionCard.dataset.suggestionId;
    localStorage.setItem("promptKeeper.mode", state.mode);
    localStorage.setItem("promptKeeper.selectedSuggestionId", state.selectedSuggestionId);
    render();
    showMobileDetail();
    return;
  }

  const card = event.target.closest("[data-prompt-id]");
  if (!card) return;
  state.mode = "library";
  state.selectedId = card.dataset.promptId;
  els.promptMenu.open = false;
  els.runOutput.hidden = true;
  state.editing = false;
  setFocusMode(false);
  state.variables = Object.create(null);
  localStorage.setItem("promptKeeper.mode", state.mode);
  localStorage.setItem("promptKeeper.selectedId", state.selectedId);
  render();
  showMobileDetail();
});

els.promptList.addEventListener("keydown", (event) => {
  if (event.target.closest("button")) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  const card = event.target.closest("[data-prompt-id], [data-suggestion-id]");
  if (!card) return;
  event.preventDefault();
  card.click();
});

window.addEventListener("keydown", (event) => {
  if ($("dialog[open]")) {
    if ((event.metaKey || event.ctrlKey) && ["k", "s", "n", "enter"].includes(event.key.toLowerCase())) event.preventDefault();
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    setFocusMode(false);
    openLauncher();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    void saveStore();
  }
  if (event.key === "Escape" && state.focusMode) setFocusMode(false);
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
    event.preventDefault();
    createPrompt();
  }
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    if (els.copyPromptBtn.getClientRects().length && !els.copyPromptBtn.disabled) els.copyPromptBtn.click();
  }
});

function showLoadError(error) {
  if (!state.meta.release) {
    fetch("/api/health").then(response => response.ok ? response.json() : null).then(health => {
      if (health?.release && !state.meta.release) setWorkspaceMeta({ ...state.meta, release: health.release });
    }).catch(() => {});
  }
  setSaveState("Load failed");
  els.retrySaveBtn.hidden = false;
  els.newPromptBtn.disabled = true;
  $("#quickLaunchBtn").disabled = true;
  showRecovery("Couldn't open the library. Your saved prompts have not been changed. Retry, or open Settings > Backups to recover.");
  showToast(error.message);
  if (LAUNCHER_MODE) {
    $("#launcherStatus").textContent = "Could not open the library. Open library to recover from Backups.";
    $("#launcherSearch").disabled = true;
    if (!$("#launcherDialog").open) $("#launcherDialog").showModal();
  }
}
setupSharedBanks({
  token: () => state.meta.sessionToken, selected: selectedPrompt, library: () => state.prompts.filter(p => !p.deletedAt),
  copyText, confirmAction, escapeHtml,
  saveCopy: async item => {
    if (!state.loaded || state.saveBlocked) { showToast("Resolve the library save issue before adding a copy."); return false; }
    addLibraryItem(item.title, item.content, isCommand(item));
    return true;
  },
});
const phone = setupPhone({
  headers: requestHeaders, prompts: () => state.prompts, selected: selectedPrompt, confirmAction,
  refreshLibrary: () => { if (idleLibrary()) void refreshLibrary("idle"); },
});
const vault = setupVault({ copyText, confirmAction, downloadJson });
setupPortable({ headers: requestHeaders, review: reviewBackup, native: nativeMessage });
const preferences = setupPreferences({
  prompts: () => state.prompts, headers: requestHeaders, toast: showToast,
  onAccessChange: access => { state.agentAccess = access; renderAgentVisibility(); },
});
void preferences.refresh();
loadStore().then(() => {
  if (!LAUNCHER_MODE) void phone.refresh();
  if (LAUNCHER_MODE) openLauncher({ refresh: false });
  else {
    const url = new URL(location.href);
    if (captured) reviewSelection();
    else setupUpdates(state.meta.release?.version);
    if (url.searchParams.has("prompt")) {
      openLibraryItem(url.searchParams.get("prompt"));
      url.searchParams.delete("prompt");
      history.replaceState(null, "", url);
    }
  }
}).catch(showLoadError).finally(() => { $("#app").inert = false; });
