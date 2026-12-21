import { colorField } from "./prompt-colors.js";

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function encoded(value, bytes) {
  if (typeof value !== "string" || !value.length || value.length % 4 !== 0) return false;
  try {
    const raw = atob(value);
    return btoa(raw) === value && (bytes === undefined ? raw.length >= 16 : raw.length === bytes);
  } catch { return false; }
}

function sealed(value, bytes) {
  return value && encoded(value.iv, 12) && encoded(value.ciphertext, bytes) &&
    Object.keys(value).every(key => key === "iv" || key === "ciphertext");
}

export function validVault(vault) {
  return vault?.version === 1 && typeof vault.id === "string" &&
    uuid.test(vault.id) &&
    ["password", "pin"].includes(vault.method) && encoded(vault.salt, 16) &&
    sealed(vault.wrappedKey, 48) && sealed(vault.contents) &&
    Object.keys(vault).every(key => ["version", "id", "method", "salt", "wrappedKey", "contents"].includes(key));
}

export function validPrivateEntries(entries) {
  if (!Array.isArray(entries)) return false;
  const ids = new Set();
  return entries.every(entry => {
    if (typeof entry?.id !== "string" || !uuid.test(entry.id) || ids.has(entry.id)) return false;
    ids.add(entry.id);
    return typeof entry.title === "string" && entry.title.trim().length > 0 && entry.title.length <= 180 &&
      typeof entry.content === "string" && entry.content.trim().length > 0 && entry.content.length <= 200000;
  });
}

export function mergePrivateEntries(existing, incoming) {
  const ids = new Set(existing.map(entry => entry.id));
  const signature = entry => JSON.stringify([entry.title, entry.content]);
  const contents = new Set(existing.map(signature));
  const merged = [...existing];
  for (const entry of incoming) {
    const text = signature(entry);
    if (ids.has(entry.id) && contents.has(text)) continue;
    const id = ids.has(entry.id) ? crypto.randomUUID() : entry.id;
    merged.push({ id, title: entry.title, content: entry.content, ...colorField(entry.color) });
    ids.add(id);
    contents.add(text);
  }
  return merged;
}
