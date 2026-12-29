import { profileDatabase } from "./browser-access.js";
import { newDataKey, openEntries, openWithPasskey, sealEntries, unlockWithSecret,
  wrapVaultKey, wrapWithPasskey } from "./encryption.js";

const workerPath = "/phone-worker.js";
const cachePrefix = "prompt-keeper-phone-";

export async function loadOffline() {
  const db = await profileDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("profile").objectStore("profile").get("offline");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// One record per profile. Only the encrypted envelope is stored. Compare and
// write in the same transaction so a late refresh cannot undo a removal.
async function replace(previous, next, signal) {
  const db = await profileDatabase();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("profile", "readwrite");
    const store = tx.objectStore("profile");
    const identity = store.getKey("identity");
    const current = store.get("offline");
    const cancel = () => { try { tx.abort(); } catch {} };
    signal?.addEventListener("abort", cancel, { once: true });
    current.onsuccess = () => {
      if (current.result?.stamp !== previous?.stamp || (next && !identity.result)) return tx.abort();
      try {
        if (next) store.put(next, "offline");
        else store.delete("offline");
      } catch { cancel(); }
    };
    tx.oncomplete = () => { signal?.removeEventListener("abort", cancel); resolve(); };
    tx.onabort = () => { signal?.removeEventListener("abort", cancel); reject(tx.error || new Error("Storage changed")); };
  });
}

async function hasShell() {
  const names = (await caches.keys()).filter(name => name.startsWith(cachePrefix));
  for (const cacheName of names) {
    const expected = Number(cacheName.slice(cachePrefix.length).split("-")[0]);
    const cache = await caches.open(cacheName);
    if ((await cache.keys()).length === expected && (await cache.match("/"))?.headers.get("X-Prompt-Keeper-Asset") === "phone")
      return true;
  }
  return false;
}

export async function installShell() {
  if (!navigator.serviceWorker || !window.caches) throw new Error("Offline storage unavailable");
  // After unregistering, the old worker can still control this open tab.
  // Re-registering the identical URL can skip installation with an empty cache.
  const restoring = (navigator.serviceWorker.controller || await navigator.serviceWorker.getRegistration("/")) && !await hasShell();
  const url = restoring ? workerPath + "?install=" + crypto.randomUUID() : workerPath;
  const registration = await navigator.serviceWorker.register(url, { updateViaCache: "none" });
  const worker = registration.installing || registration.waiting || registration.active;
  if (!worker || new URL(worker.scriptURL).pathname !== workerPath) throw new Error("App installation failed");
  if (worker.state !== "activated") {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(false), 20_000);
      const finish = ok => {
        clearTimeout(timeout);
        worker.removeEventListener("statechange", changed);
        if (ok) resolve();
        else reject(new Error("App installation failed"));
      };
      const changed = () => {
        if (worker.state === "activated") finish(true);
        if (worker.state === "redundant") finish(false);
      };
      worker.addEventListener("statechange", changed);
      changed();
    });
  }
  if (!await hasShell()) throw new Error("Incomplete app installation");
}

export async function removeShell() {
  const registration = await navigator.serviceWorker?.getRegistration("/");
  const worker = registration?.active || registration?.installing;
  if (worker && new URL(worker.scriptURL).pathname === workerPath) await registration.unregister();
  if (window.caches) {
    for (const name of await caches.keys()) if (name.startsWith(cachePrefix)) await caches.delete(name);
  }
}
export async function removeOffline(record) {
  await replace(record, null);
  await removeShell().catch(() => {});
}

export function expired(record, now = Date.now()) {
  return !Number.isSafeInteger(record.until) || !Number.isSafeInteger(record.savedAt) ||
    now >= record.until || now < record.savedAt - 300_000;
}

export async function protectOffline(method, secret, signal) {
  const id = "phone/" + crypto.randomUUID();
  const key = await newDataKey();
  const protection = method === "passkey"
    ? { id, method, binding: await wrapWithPasskey(id, key, "Offline prompts", signal) }
    : await wrapVaultKey({ id }, key, "password", secret);
  signal.throwIfAborted();
  return { key, protection };
}

export async function saveOffline({ key, protection }, data, previous, signal) {
  if (!data.offlineGrant || !data.prompts?.length) throw new Error("No prompts available");
  const snapshot = { ...data, savedAt: Date.now() };
  const contents = await sealEntries(protection.id, key, snapshot);
  const record = { ...protection, stamp: crypto.randomUUID(), contents, savedAt: snapshot.savedAt, until: data.until };
  signal.throwIfAborted();
  if (expired(record)) throw new Error("Expired");
  await replace(previous, record, signal);
  return { record, key, snapshot };
}

export async function unlockOffline(record, secret, signal) {
  if (expired(record)) throw new Error("Expired");
  const key = record.method === "passkey" ? await openWithPasskey(record.id, record.binding, signal)
    : await unlockWithSecret(record, secret);
  const snapshot = await openEntries(record, key);
  // The visible timestamps are only hints. Enforce the authenticated deadline,
  // including after an iOS suspension or a credential prompt.
  if (expired(snapshot) || record.until !== snapshot.until || record.savedAt !== snapshot.savedAt ||
      !snapshot.offlineGrant || !Array.isArray(snapshot.prompts) || !snapshot.prompts.length ||
      (await loadOffline())?.stamp !== record.stamp) throw new Error("Copy changed");
  signal.throwIfAborted();
  return { record, key, snapshot };
}
