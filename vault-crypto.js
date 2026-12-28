import { dataKey, decode, encode, openWithPasskey, passkeysAvailable, seal, unseal, wrapWithPasskey } from "./encryption.js";
export { createVault, openEntries, sealEntries, unlockWithSecret, wrapVaultKey } from "./encryption.js";

const encoder = new TextEncoder();
export function sealDraft(id, key, draft) {
  return seal(key, encoder.encode(JSON.stringify(draft)), id + "/draft");
}
export async function openDraft(id, key, box) {
  const plain = await unseal(key, box, id + "/draft");
  return JSON.parse(new TextDecoder().decode(plain));
}

const nativeDevice = window.webkit?.messageHandlers?.privateVaultDevice;
const bindingName = id => "promptKeeper.deviceUnlock." + id;

export function deviceBinding(id) {
  try { return JSON.parse(localStorage.getItem(bindingName(id))); } catch { return null; }
}
export async function deviceAvailable() {
  if (nativeDevice) return nativeDevice.postMessage({ action: "available" });
  return location.hostname === "localhost" && passkeysAvailable();
}
export async function enableDevice(id, key, signal) {
  let binding;
  if (nativeDevice) {
    const raw = await crypto.subtle.exportKey("raw", key);
    const sealed = await nativeDevice.postMessage({ action: "enroll", id, key: encode(raw) });
    binding = { type: "touchId", ...sealed };
  } else binding = await wrapWithPasskey(id, key, "Private prompts", signal);
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  localStorage.setItem(bindingName(id), JSON.stringify(binding));
}
export async function unlockWithDevice(id, binding, signal) {
  if (binding.type === "touchId" && nativeDevice) {
    return dataKey(decode(await nativeDevice.postMessage({ action: "unlock", id, handle: binding.handle, peer: binding.peer, sealed: binding.sealed })));
  }
  return openWithPasskey(id, binding, signal);
}
export function disableDevice(id) {
  localStorage.removeItem(bindingName(id));
}
