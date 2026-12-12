import { appFetch as fetch } from "./browser-access.js";
import { isCommand, itemText, itemVariables, inputControl, inputOptions } from "./template.js";

export function setupSharedBanks({
  token,
  library,
  selected,
  saveCopy,
  escapeHtml: h,
  copyText,
  confirmAction
}) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("sharedDialog"),
    root = $("sharedContent"),
    heading = $("sharedHeading"),
    back = $("sharedBack"),
    message = $("sharedMessage");
  let view = "home",
    home,
    detail,
    prompt,
    draft,
    pending,
    issued,
    connectUrl,
    revocationPending = false,
    busy = false,
    generation = 0,
    timer;
  let codeBack = "people",
    promptDraftDirty = false,
    conflict = false,
    lastFormId = "",
    values = {};
  const btn = (op, label, style = "", value = "") =>
    `<button type="button" class="btn small ${style}" data-op="${op}" data-value="${h(value)}">${h(label)}</button>`;
  const submit = (label) => `<button class="btn primary" type="submit">${h(label)}</button>`;
  const row = (main, actions = "") =>
    `<div class="shared-row"><div>${main}</div><div class="shared-actions">${actions}</div></div>`;
  const linkRow = (op, id, name, meta) =>
    `<button type="button" class="shared-list-button" data-op="${op}" data-value="${h(id)}"><strong>${h(name)}</strong><span>${h(meta)}</span></button>`;
  const empty = (text) => `<p class="shared-empty">${h(text)}</p>`;
  function field(label, control) {
    const fieldId = "shared-field-" + encodeURIComponent(label);
    return `<div class="shared-field"><label for="${fieldId}">${h(label)}</label>${control.replace(/^<(input|select|textarea)/, '<$1 id="' + fieldId + '"')}</div>`;
  }
  const textInput = (name, max, placeholder = "") =>
    `<input name="${name}" required maxlength="${max}" placeholder="${h(placeholder)}" autocomplete="off">`;
  const tabs = (first, a, second, b) =>
    `<div class="shared-tabs" role="group" aria-label="Sections">${[
      [first, a],
      [second, b]
    ]
      .map(
        ([name, op]) => `<button type="button" data-op="${op}" aria-pressed="${view === op}">${name}</button>`
      )
      .join("")}</div>`;
  function status(text = "", error = false) {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle("shared-error", error);
  }
  async function rpc(action, data = {}) {
    let response;
    try {
      const sessionToken = token() || (await (await fetch("/api/shared/session")).json()).sessionToken;
      response = await fetch("/api/shared", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Prompt-Keeper-Token": sessionToken },
        body: JSON.stringify({ action, ...data })
      });
    } catch {
      throw new Error("Couldn’t reach Prompt Keeper. Try again.");
    }
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || "Couldn’t complete the request.");
      error.status = response.status;
      error.code = result.code;
      throw error;
    }
    return result;
  }
  function setView(next, focus = true) {
    const keep = document.activeElement?.closest("[data-op]");
    view = next;
    generation++;
    status();
    draw();
    if (focus) {
      dialog.scrollTop = 0;
      (root.querySelector("[data-autofocus]") || heading).focus({ preventScroll: true });
    } else if (keep && !keep.isConnected) {
      [...root.querySelectorAll("[data-op]")]
        .find((el) => el.dataset.op === keep.dataset.op && el.dataset.value === keep.dataset.value)
        ?.focus({ preventScroll: true });
    }
  }
  async function loadHome(next = "home") {
    const result = await rpc("home");
    if (result.connected === false) {
      connectUrl = result.connectUrl;
      revocationPending = result.revocationPending === true;
      home = detail = prompt = issued = null;
      setView("setup");
      return;
    }
    home = result;
    setView(pending ? "selectBank" : next);
  }
  async function openBank(id, next = "bank") {
    try {
      detail = await rpc("bank", { bank: id });
      setView(next);
    } catch (e) {
      if (e.status !== 423) throw e;
      showPausedBank(id);
    }
  }
  function showPausedBank(id) {
    const bank = home?.banks.find((item) => item.id === id);
    if (!bank) throw new Error("Return to Shared banks and try again.");
    prompt = null;
    detail = { bank: { ...bank, paused: 1 }, members: [], prompts: [] };
    setView("pausedBank");
  }
  async function openPrompt(id) {
    prompt = await rpc("prompt", { bank: detail.bank.id, id });
    values = Object.create(null);
    setView("prompt");
  }
  function compose(item) {
    draft = item
      ? { ...item }
      : { id: crypto.randomUUID(), title: "", content: "", kind: "prompt", revision: 0 };
    promptDraftDirty = false;
    conflict = false;
    setView("compose");
  }
  function pendingInvites(list) {
    return list
      .map((i) =>
        row(h(i.recipient || "One-time invitation code") + (i.bank ? (i.role === "viewer" ? " · Viewer" : " · Editor") : ""), btn("revoke", "Cancel invitation", "ghost", i.id))
      )
      .join("");
  }
  function draw() {
    let title = "Shared banks",
      html = "";
    const b = detail?.bank,
      owner = b && b.owner === home?.me.id,
      viewer = !owner && (view === "prompt" ? prompt?.role ?? b?.role : b?.role) === "viewer";
    back.hidden = ["home", "people", "setup", "offline", "loading"].includes(view);
    back.textContent = "‹ Back";
    if (view === "loading" || view === "offline") {
      html =
        view === "loading"
          ? empty("Opening shared banks…")
          : btn("retry", "Try again", "primary") + btn("disconnect", "Disconnect this computer", "ghost");
    } else if (view === "setup") {
      html = `<p class="shared-intro">Create a bank with friends or teammates. Only prompts you add to a bank are shared.</p><a class="btn primary shared-connect" href="${h(connectUrl)}" target="_blank" rel="noreferrer">Get connection code</a><form data-form="pair">${field("Connection code", textInput("code", 60, "PKD-…"))}${submit("Connect this computer")}</form>`;
      if (revocationPending) html += empty("Disconnected here. Open Shared banks when you’re online to finish revoking this computer’s access.") + btn("retry", "Retry revocation");
    } else if (view === "home" || view === "people") {
      html = tabs("Banks", "home", "People", "people");
      if (view === "home") {
        html += `<div class="shared-actions">${btn("create", "New bank", "primary")}${btn("join", "Use invitation code")}</div>`;
        if (home.incoming.length)
          html +=
            "<h3>Invitations</h3>" +
            home.incoming
              .map((i) =>
                row(
                  `<strong>${h(i.bank)}</strong><small>Invited by ${h(i.sender)} · ${i.role === "viewer" ? "Viewer" : "Editor"}</small>`,
                  btn("accept", "Join", "primary", i.id) + btn("decline", "Decline", "ghost", i.id)
                )
              )
              .join("");
        html += home.banks.length
          ? '<div class="shared-list">' +
            home.banks
              .map((i) =>
                linkRow(
                  "openBank",
                  i.id,
                  i.name,
                  (i.owner === home.me.id ? "Owner · " : i.role === "viewer" ? "Viewer · " : "Editor · ") +
                    (i.paused ? "Paused · " : "") +
                    i.people +
                    (i.people === 1 ? " member" : " members")
                )
              )
              .join("") +
            "</div>"
          : empty("Create your first bank or join one with an invitation.");
      } else {
        html += `<div class="shared-actions">${btn("friendCode", "Invite a person", "primary")}${btn("join", "Use invitation code")}</div>`;
        html += home.friends.length
          ? home.friends.map((i) => row(h(i.name), btn("unfriend", "Remove", "ghost", i.id))).join("")
          : empty("People you connect with here can be invited to any bank you own.");
        const invites = home.outgoing.filter((i) => !i.bank);
        if (invites.length) html += "<h3>Pending invitations</h3>" + pendingInvites(invites);
      }
      html += `<div class="shared-foot"><span>Connected as ${h(home.me.name)}</span>${btn("refresh", "Refresh", "ghost")}${btn("disconnect", "Disconnect", "ghost")}</div>`;
    } else if (view === "create" || view === "join") {
      title = view === "create" ? "New shared bank" : "Use invitation code";
      html =
        view === "create"
          ? `<form data-form="create">${field("Bank name", textInput("name", 80, "e.g. Design team"))}${submit("Create bank")}</form>`
          : `<form data-form="join">${field("Invitation code", textInput("code", 60, "PKI-…"))}${submit("Accept invitation")}</form>`;
    } else if (view === "selectBank") {
      title = "Share to a bank";
      html =
        `<p class="shared-intro">Choose where to share a copy of <strong>${h(pending.title)}</strong>.</p>` +
        home.banks
          .filter((i) => !i.paused && i.role !== "viewer")
          .map((i) =>
            linkRow("publishTo", i.id, i.name, i.people + (i.people === 1 ? " member" : " members"))
          )
          .join("") +
        btn("create", "New bank", home.banks.length ? "ghost" : "primary");
    } else if (view === "pausedBank") {
      title = b.name;
      html =
        empty("The owner has paused sharing. You can open this bank again when sharing resumes.") +
        btn("retryBank", "Check again") +
        btn("leave", "Leave bank", "ghost");
    } else if (view === "bank" || view === "members") {
      title = b.name;
      html = tabs("Prompts", "bank", "Members", "members");
      if (b.paused) html += empty("Sharing is paused. Only you can open this bank.");
      if (view === "bank") {
        html += `<div class="shared-actions">${viewer ? '<span class="muted">View only</span>' : btn("newPrompt", "Add prompt", "primary")}${owner && !b.paused ? btn("invite", "Invite people") : ""}${btn("refresh", "Refresh", "ghost")}</div>`;
        html += detail.prompts.length
          ? '<div class="shared-list">' +
            detail.prompts
              .map((i) => linkRow("openPrompt", i.id, i.title, i.kind === "command" ? "Command" : "Prompt"))
              .join("") +
            "</div>"
          : empty(viewer ? "This bank has no prompts yet." : "Add a prompt from your library or write one for this bank.");
      } else {
        if (owner && !b.paused) html += btn("invite", "Invite people", "primary");
        html += detail.members
          .map((i) =>
            row(
              `<strong>${h(i.name)}${i.id === home.me.id ? " (you)" : ""}</strong><small>${b.owner === i.id ? "Owner" : i.role === "viewer" ? "Viewer" : "Editor"}</small>`,
              owner && i.id !== home.me.id ? btn("changeRole", i.role === "viewer" ? "Make editor" : "Make viewer", "", i.id) + btn("removeMember", "Remove", "ghost", i.id) : ""
            )
          )
          .join("");
        const invites = home.outgoing.filter((i) => i.bank === b.id);
        if (owner && invites.length) html += "<h3>Pending invitations</h3>" + pendingInvites(invites);
        html +=
          '<div class="shared-foot">' +
          (owner
            ? btn("pauseBank", b.paused ? "Resume sharing" : "Pause sharing") +
              btn("deleteBank", "Delete bank", "ghost danger")
            : btn("leave", "Leave bank", "ghost danger")) +
          "</div>";
      }
    } else if (view === "invite") {
      title = "Invite to " + b.name;
      html = `${field("Access", '<select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select>')}<p class="shared-intro">Viewers can copy prompts. Editors can also add, change and remove them.</p>${btn("bankCode", "Create invitation code", "primary")}`;
      const people = home.friends.filter((f) => !detail.members.some((m) => m.id === f.id));
      if (people.length)
        html +=
          "<h3>Your people</h3>" +
          people
            .map((f) =>
              row(
                h(f.name),
                home.outgoing.some((i) => i.bank === b.id && i.recipientId === f.id)
                  ? '<span class="muted">Invited</span>'
                  : btn("inviteFriend", "Invite", "", f.id)
              )
            )
            .join("");
    } else if (view === "code") {
      title = codeBack === "people" ? "Invite a person" : "Bank invitation";
      html = `<p class="shared-intro">Send this code to one person. In Prompt Keeper, they can open <strong>Shared banks → Use invitation code</strong>. It expires in seven days.</p>${field("One-time invitation", `<input readonly value="${h(issued)}">`)}${btn("copyCode", "Copy code", "primary")}`;
    } else if (view === "compose") {
      title = draft.revision ? "Edit shared prompt" : "Add to " + b.name;
      const options = library();
      let source = "";
      if (!draft.revision && !pending && options.length)
        source = field(
          "Start from",
          `<select name="source"><option value="">Write a new prompt</option>${options.map((p) => `<option value="${h(p.id)}">${h(p.title)}</option>`).join("")}</select>`
        );
      html = `<form data-form="save">${source}${field("Title", `<input name="title" value="${h(draft.title)}" required maxlength="180">`)}${field("Type", `<select name="kind"><option value="prompt">Prompt</option><option value="command" ${draft.kind === "command" ? "selected" : ""}>Terminal command</option></select>`)}${field("Text", `<textarea name="content" rows="7" maxlength="100000" required>${h(draft.content)}</textarea>`)}<p class="muted">The title and text are shared with everyone in this bank.</p><div class="shared-actions">${submit(draft.revision ? "Save changes" : "Add to bank")}${conflict ? btn("saveCopy", "Save as a separate prompt") : ""}</div></form>`;
    } else if (view === "prompt") {
      title = prompt.title;
      html = `<div class="shared-actions">${btn("copyPrompt", isCommand(prompt) ? "Copy command" : "Copy prompt", "primary")}${btn("toLibrary", "Save to my library")}${viewer ? "" : btn("edit", "Edit")}</div>`;
      const options = inputOptions(prompt);
      for (const name of itemVariables(prompt))
        html += field(
          name,
          inputControl(`data-variable="${h(name)}"`, name, values, options, h)
        );
      html += `<pre class="shared-preview"></pre><div class="shared-foot">${btn("refresh", "Refresh", "ghost")}${viewer ? "" : btn("removePrompt", "Remove from bank", "ghost danger")}</div>`;
    }
    heading.textContent = title;
    root.innerHTML = html;
    if (view === "prompt") preview();
  }
  function preview() {
    root.querySelector(".shared-preview").textContent = itemText(prompt, values);
    root.querySelector('[data-op="copyPrompt"]').disabled = itemVariables(prompt).some(
      (k) => !values[k]?.trim()
    );
  }
  async function refresh() {
    if (view === "home" || view === "people") return loadHome(view);
    if (view === "prompt") {
      prompt = await rpc("prompt", { bank: detail.bank.id, id: prompt.id });
      return setView("prompt", false);
    }
    if (view === "bank" || view === "members") {
      const result = await rpc("home");
      if (!result.me) return loadHome();
      home = result;
      return openBank(detail.bank.id, view);
    }
  }
  async function discard() {
    return (
      !promptDraftDirty ||
      (await confirmAction(
        "Discard this draft?",
        "Your edits to the shared prompt have not been saved.",
        "Discard draft"
      ))
    );
  }
  async function goBack() {
    if (view === "compose" && !(await discard())) return;
    promptDraftDirty = false;
    if (view === "code")
      return codeBack === "people" ? loadHome("people") : openBank(detail.bank.id, "members");
    if (view === "compose" && draft.revision) return openPrompt(draft.id);
    if (view === "invite" || view === "prompt" || view === "compose") {
      pending = null;
      return openBank(detail.bank.id);
    }
    if (view === "create" && pending) return loadHome();
    pending = null;
    return loadHome();
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    generation++;
    status();
    dialog.setAttribute("aria-busy", "true");
    root.inert = true;
    try {
      await fn();
    } catch (e) {
      if (view === "loading") setView("offline");
      if (view === "compose" && e.status === 409) {
        conflict = true;
        draw();
      }
      if (([401, 403, 404, 423].includes(e.status) || e.code === "sharing_paused") && view === "compose") {
        root
          .querySelector("form .shared-actions")
          ?.insertAdjacentHTML(
            "beforeend",
            root.querySelector('[data-op="copyDraft"]') ? "" : btn("copyDraft", "Copy my draft")
          );
      } else if (e.code === "sharing_paused") {
        prompt = null;
        detail = null;
        home = null;
        setView("offline");
      } else if (e.status === 423 && detail) {
        showPausedBank(detail.bank.id);
      } else if (e.status === 404 && ["prompt", "bank", "members"].includes(view)) {
        prompt = detail = null;
        await loadHome().catch(() => setView("offline"));
      } else if (e.status === 401 && view !== "setup") {
        await loadHome().catch(() => setView("offline"));
      }
      status(e.message, true);
    } finally {
      root.inert = false;
      dialog.removeAttribute("aria-busy");
      busy = false;
    }
  }
  function copyFromLibrary(source) {
    const item = library().find((p) => p.id === source);
    if (!item) return;
    const form = root.querySelector("form");
    form.elements.title.value = item.title;
    form.elements.content.value = item.content;
    form.elements.kind.value = isCommand(item) ? "command" : "prompt";
    rememberDraft(form);
  }
  function rememberDraft(form) {
    draft.title = form.elements.title.value;
    draft.content = form.elements.content.value;
    draft.kind = form.elements.kind.value;
    promptDraftDirty = true;
  }
  async function save() {
    await rpc("savePrompt", { bank: detail.bank.id, ...draft });
    promptDraftDirty = false;
    pending = null;
    await openPrompt(draft.id);
    status("Saved to " + detail.bank.name + ".");
  }
  async function action(op, value) {
    const bank = detail?.bank.id;
    switch (op) {
      case "retry":
        return loadHome();
      case "refresh":
        return refresh();
      case "home":
      case "people":
        return loadHome(op);
      case "create":
        lastFormId = crypto.randomUUID();
        return setView("create");
      case "join":
        return setView("join");
      case "openBank":
        return openBank(value);
      case "retryBank":
        return openBank(bank);
      case "bank":
      case "members":
        home = await rpc("home");
        return openBank(bank, op);
      case "openPrompt":
        return openPrompt(value);
      case "publishTo":
        await openBank(value);
        if (view === "pausedBank" || detail.bank.role === "viewer") return;
        return compose({ ...pending, id: crypto.randomUUID(), revision: 0 });
      case "newPrompt":
        pending = null;
        return compose();
      case "edit":
        return compose(prompt);
      case "invite":
        home = await rpc("home");
        return setView("invite");
      case "friendCode":
      case "bankCode": {
        issued = (await rpc("invite", op === "bankCode" ? { bank, role: root.querySelector('[name="role"]').value } : {})).code;
        codeBack = op === "bankCode" ? "members" : "people";
        return setView("code");
      }
      case "inviteFriend":
        await rpc("invite", { bank, person: value, role: root.querySelector('[name="role"]').value });
        home = await rpc("home");
        setView("invite");
        return status("Invitation sent.");
      case "copyCode":
        if (await copyText(issued, "Invitation code")) status("Invitation code copied.");
        return;
      case "copyDraft":
        if (await copyText(draft.title + "\n\n" + draft.content, "Draft")) status("Draft copied.");
        return;
      case "accept": {
        const r = await rpc("accept", { invite: value });
        home = await rpc("home");
        return openBank(r.bank);
      }
      case "revoke":
      case "decline":
        await rpc("dismiss", { invite: value });
        return refresh();
      case "unfriend":
        if (
          await confirmAction(
            "Remove this person?",
            "You can still share banks where you are both members.",
            "Remove person"
          )
        ) {
          await rpc("removeFriend", { person: value });
          await loadHome("people");
        }
        return;
      case "changeRole": {
        const member = detail.members.find(m => m.id === value);
        const role = member.role === "viewer" ? "editor" : "viewer";
        if (!await confirmAction("Change " + member.name + "’s access?", role === "editor" ? "Editors can add, edit and remove shared prompts." : "Viewers can read and copy shared prompts.", "Make " + role)) return;
        await rpc("setRole", { bank, person: value, role });
        return openBank(bank, "members");
      }
      case "removeMember":
        if (
          await confirmAction("Remove this member?", "They will lose access to this bank.", "Remove member")
        ) {
          await rpc("removeMember", { bank, person: value });
          await refresh();
        }
        return;
      case "pauseBank": {
        const paused = !detail.bank.paused;
        if (
          paused &&
          !(await confirmAction(
            "Pause sharing?",
            "Members will lose access to this bank and pending invitations will be canceled. You can resume sharing at any time.",
            "Pause sharing"
          ))
        )
          return;
        await rpc("setPaused", { bank, paused });
        await refresh();
        return;
      }
      case "leave":
      case "deleteBank":
        if (
          await confirmAction(
            op === "leave" ? "Leave this bank?" : "Delete this bank?",
            op === "leave"
              ? "You will need another invitation to rejoin."
              : "This removes the bank and its shared prompts for every member.",
            op === "leave" ? "Leave bank" : "Delete bank"
          )
        ) {
          await rpc(op, { bank });
          await loadHome();
        }
        return;
      case "disconnect":
        if (
          await confirmAction(
            "Disconnect this computer?",
            "You can reconnect with the same account to see your banks again.",
            "Disconnect"
          )
        ) {
          const result = await rpc("disconnect");
          connectUrl = result.connectUrl;
          revocationPending = result.revocationPending === true;
          home = detail = prompt = pending = draft = issued = null;
          values = {};
          setView("setup");
        }
        return;
      case "removePrompt":
        if (
          await confirmAction(
            "Remove this shared prompt?",
            "It will be removed for every member of this bank.",
            "Remove prompt"
          )
        ) {
          await rpc("removePrompt", { bank, id: prompt.id, revision: prompt.revision });
          await openBank(bank);
        }
        return;
      case "copyPrompt":
      case "toLibrary": {
        const generationAtClick = generation;
        const checked = rpc("prompt", { bank, id: prompt.id }).then(latest => {
          if (!dialog.open || generation !== generationAtClick) throw new Error("Open the prompt and try again.");
          if (latest.revision !== prompt.revision) {
            prompt = latest;
            setView("prompt");
            throw new Error("This prompt changed. Review the updated text first.");
          }
          return latest;
        });
        if (op === "toLibrary") {
          if (await saveCopy(await checked)) dialog.close();
          return;
        }
        const text = checked.then(latest => itemText(latest, values, true));
        // Safari requires clipboard.write during the click. Resolve its data only after the access check.
        if (!window.webkit?.messageHandlers?.promptKeeper && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
          try {
            const contents = text.then(value => new Blob([value], { type: "text/plain" }));
            await navigator.clipboard.write([new ClipboardItem({ "text/plain": contents })]);
            status("Copied."); return;
          } catch { /* Preserve an access error or use the app's clipboard fallback. */ }
        }
        if (await copyText(await text, isCommand(prompt) ? "Command" : "Prompt")) status("Copied.");
        return;
      }
      case "saveCopy":
        draft.id = crypto.randomUUID();
        draft.revision = 0;
        conflict = false;
        return save();
    }
  }
  root.addEventListener("click", (e) => {
    const el = e.target.closest("button[data-op]");
    if (el) void run(() => action(el.dataset.op, el.dataset.value));
  });
  root.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    void run(async () => {
      const fields = form.elements;
      switch (form.dataset.form) {
        case "pair":
          await rpc("pair", { code: fields.code.value.trim() });
          return loadHome();
        case "create": {
          const r = await rpc("createBank", { id: lastFormId, name: fields.name.value.trim() });
          home = await rpc("home");
          await openBank(r.id);
          if (pending) compose({ ...pending, id: crypto.randomUUID(), revision: 0 });
          return;
        }
        case "join": {
          const r = await rpc("accept", { code: fields.code.value.trim() });
          home = await rpc("home");
          return r.bank ? openBank(r.bank) : loadHome("people");
        }
        case "save":
          rememberDraft(form);
          return save();
      }
    });
  });
  root.addEventListener("change", (e) => {
    if (e.target.name === "source") void copyFromLibrary(e.target.value);
  });
  root.addEventListener("input", (e) => {
    if (view === "compose" && e.target.name !== "source") rememberDraft(e.target.form);
    if (view === "prompt" && e.target.hasAttribute("data-variable")) {
      values[e.target.dataset.variable] = e.target.value;
      preview();
    }
  });
  async function open(share) {
    if (dialog.open) return;
    pending = share
      ? { title: share.title, content: share.content, kind: isCommand(share) ? "command" : "prompt" }
      : null;
    detail = null;
    promptDraftDirty = false;
    dialog.showModal();
    setView("loading");
    await run(() => loadHome());
    timer = setInterval(poll, 15000);
  }
  async function poll() {
    if (
      !dialog.open ||
      busy ||
      document.hidden ||
      !["home", "people", "bank", "members", "prompt"].includes(view)
    )
      return;
    const seq = generation,
      isBank = view === "bank" || view === "members";
    try {
      if (view === "prompt") {
        const latest = await rpc("prompt", { bank: detail.bank.id, id: prompt.id });
        if (seq !== generation || busy || !dialog.open || (latest.revision === prompt.revision && latest.role === prompt.role)) return;
        const active = document.activeElement,
          variable = active?.dataset.variable;
        const selection = variable ? [active.selectionStart, active.selectionEnd] : null;
        prompt = latest;
        setView("prompt", false);
        const input =
          variable &&
          [...root.querySelectorAll("[data-variable]")].find((el) => el.dataset.variable === variable);
        if (input instanceof HTMLInputElement) {
          input.focus({ preventScroll: true });
          input.setSelectionRange(...selection);
        }
        return;
      }
      const data = await rpc(isBank ? "bank" : "home", isBank ? { bank: detail.bank.id } : {});
      if (seq !== generation || busy || !dialog.open) return;
      if (data.connected === false) {
        connectUrl = data.connectUrl;
        setView("setup");
        return;
      }
      if (JSON.stringify(data) !== JSON.stringify(isBank ? detail : home)) {
        if (isBank) detail = data;
        else home = data;
        setView(view, false);
      }
    } catch (e) {
      if (seq !== generation || busy || !dialog.open) return;
      if (e.code === "sharing_paused") {
        prompt = null;
        detail = null;
        home = null;
        setView("offline");
        status(e.message, true);
      } else if (e.status === 423 && detail) {
        showPausedBank(detail.bank.id);
      } else if (e.status === 404 || e.status === 401) {
        await run(() => loadHome());
      } else status(e.message, true);
    }
  }
  document.addEventListener("visibilitychange", poll);
  window.addEventListener("focus", poll);
  $("sharedBanksBtn").onclick = () => open(null);
  $("shareToBankBtn").onclick = () => {
    $("promptMenu").open = false;
    const p = selected();
    if (p && !p.deletedAt) void open(p);
  };
  back.onclick = () => run(goBack);
  async function close() {
    if (!busy && (await discard())) dialog.close();
  }
  $("sharedClose").onclick = close;
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    void close();
  });
  dialog.addEventListener("close", () => {
    clearInterval(timer);
    generation++;
    pending = null;
    home = null;
    detail = null;
    prompt = null;
    draft = null;
    issued = null;
    root.replaceChildren();
  });
}
