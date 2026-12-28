// Browser profiles keep a non-exportable signing key. The short-lived session stays in memory.
let access, opening, database;
const post = (path, data, signal) => window.fetch(path, {
  method: "POST", redirect: "error", signal, cache: "no-store", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data)
});
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));

export function profileDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const req = indexedDB.open("prompt-keeper-browser", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("profile");
    req.onsuccess = () => {
      req.result.onclose = () => { database = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  return database;
}
async function profile(value) {
  const db = await profileDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("profile", value ? "readwrite" : "readonly");
    const store = tx.objectStore("profile");
    const req = value ? store.put(value, "identity") : store.get("identity");
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
async function exchange(data, signal) {
  const res = await post("/api/access", data, signal);
  if (!res.ok) throw Object.assign(new Error(res.status === 401 ? "Get a new browser code in Workspace settings and try again." : "Couldn’t connect to Prompt Keeper. Try again."), { status: res.status });
  return res.json();
}
async function enroll(code, signal) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const publicKey = base64(await crypto.subtle.exportKey("spki", keys.publicKey));
  const result = await exchange({ action: "enroll", code: code.trim(), publicKey }, signal);
  // Browsing with storage disabled is still possible for this tab.
  await profile({ id: result.id, privateKey: keys.privateKey }).catch(() => {});
  return result.access;
}
async function resume(signal) {
  const saved = await profile();
  if (!saved) return null;
  const { nonce } = await exchange({ action: "challenge", id: saved.id }, signal);
  const signature = base64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, saved.privateKey,
    new TextEncoder().encode("Prompt Keeper browser v1 " + nonce)));
  return (await exchange({ action: "resume", id: saved.id, nonce, signature }, signal)).access;
}
// Phone pages have a separate HTTPS origin and never use the desktop handoff dialog.
export async function connectProfile(code, signal) {
  return code ? enroll(code, signal) : resume(signal);
}

export async function forgetProfile() {
  access = null;
  const db = await profileDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("profile", "readwrite");
    tx.objectStore("profile").delete("identity");
    tx.objectStore("profile").delete("offline");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
function askForCode(reason) {
  const dialog = document.getElementById("localAccessDialog"), form = document.getElementById("localAccessForm");
  const input = document.getElementById("localAccessCode"), message = document.getElementById("localAccessStatus");
  message.textContent = reason;
  dialog.oncancel = event => event.preventDefault();
  dialog.showModal();
  input.focus();
  return new Promise(resolve => {
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector("button");
      if (button.disabled) return;
      button.disabled = true;
      try {
        access = await enroll(input.value);
        form.reset(); dialog.close(); form.onsubmit = null;
        resolve();
      } catch (e) { message.textContent = e.message; input.select(); }
      finally { button.disabled = false; }
    };
  });
}
async function connect(code) {
  let message = "";
  if (window.promptKeeperNativeAccess) {
    access = window.promptKeeperNativeAccess;
    return;
  }
  try {
    access = await resume();
    if (access) return;
  } catch { /* An expired profile can enroll again. */ }
  if (code) {
    try { access = await enroll(code); return; } catch (e) { message = e.message; }
  }
  return askForCode(message);
}
export function initializeLocalAccess() {
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.slice(1)).get("connect");
  if (code) { url.hash = ""; history.replaceState(null, "", url); }
  opening ??= connect(code).finally(() => { opening = undefined; });
  return opening;
}
export async function appFetch(url, options = {}) {
  if (!String(url).startsWith("/api/")) return window.fetch(url, options);
  if (!access) await initializeLocalAccess();
  const send = () => {
    const headers = new Headers(options.headers);
    headers.set("X-Prompt-Keeper-Access", access);
    return window.fetch(url, { ...options, headers, redirect: "error" });
  };
  const used = access;
  const res = await send();
  if (res.status !== 401 || res.headers.get("X-Prompt-Keeper-Authorization") !== "required") return res;
  if (used === access) access = null;
  if (!access) await initializeLocalAccess();
  return send();
}
