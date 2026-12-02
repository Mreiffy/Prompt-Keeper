const encoder = new TextEncoder();
const aes = { name: "AES-GCM", length: 256 };
const random = bytes => crypto.getRandomValues(new Uint8Array(bytes));

function encode(bytes) {
  const data = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < data.length; i += 16384) binary += String.fromCharCode(...data.subarray(i, i + 16384));
  return btoa(binary);
}
function decode(string) { return Uint8Array.from(atob(string), char => char.charCodeAt(0)); }

async function seal(key, bytes, context) {
  const iv = random(12);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(context) }, key, bytes);
  return { iv: encode(iv), ciphertext: encode(ciphertext) };
}
async function unseal(key, box, context) {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(box.iv), additionalData: encoder.encode(context) }, key, decode(box.ciphertext));
}
function dataKey(raw) { return crypto.subtle.importKey("raw", raw, aes, true, ["encrypt", "decrypt"]); }
async function passwordKey(secret, salt) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveKey"]);
  // The work factor is part of the v1 format.
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, material, aes, false, ["encrypt", "decrypt"]);
}

export async function createVault(method, secret) {
  const id = crypto.randomUUID();
  const key = await crypto.subtle.generateKey(aes, true, ["encrypt", "decrypt"]);
  const contents = await sealEntries(id, key, []);
  return { key, vault: await wrapVaultKey({ version: 1, id, contents }, key, method, secret) };
}
export async function wrapVaultKey(vault, key, method, secret) {
  const salt = random(16);
  const wrappingKey = await passwordKey(secret, salt);
  const wrappedKey = await seal(wrappingKey, await crypto.subtle.exportKey("raw", key), vault.id + "/key");
  return { ...vault, method, salt: encode(salt), wrappedKey };
}
export async function unlockWithSecret(vault, secret) {
  const wrappingKey = await passwordKey(secret, decode(vault.salt));
  return dataKey(await unseal(wrappingKey, vault.wrappedKey, vault.id + "/key"));
}
export function sealEntries(id, key, entries) { return seal(key, encoder.encode(JSON.stringify(entries)), id + "/entries"); }
export async function openEntries(vault, key) {
  const plain = await unseal(key, vault.contents, vault.id + "/entries");
  return JSON.parse(new TextDecoder().decode(plain));
}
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
  if (location.hostname !== "localhost" || !window.PublicKeyCredential || !navigator.credentials) return false;
  const capabilities = await PublicKeyCredential.getClientCapabilities?.();
  return capabilities?.["extension:prf"] !== false;
}
async function assertion(binding, signal) {
  const credential = await navigator.credentials.get({ signal, publicKey: {
    challenge: random(32), timeout: 60000, userVerification: "required",
    allowCredentials: [{ type: "public-key", id: decode(binding.credential) }],
    extensions: { prf: { eval: { first: decode(binding.salt) } } },
  } });
  const result = credential?.getClientExtensionResults().prf?.results?.first;
  if (!result || !(new Uint8Array(credential.response.authenticatorData)[32] & 4)) {
    throw new Error("This authenticator cannot unlock encrypted prompts. Use your password or PIN.");
  }
  return result;
}
async function deviceKey(bytes) { return crypto.subtle.importKey("raw", bytes, aes, false, ["encrypt", "decrypt"]); }

export async function enableDevice(id, key, signal) {
  const raw = await crypto.subtle.exportKey("raw", key);
  let binding;
  if (nativeDevice) {
    const sealed = await nativeDevice.postMessage({ action: "enroll", id, key: encode(raw) });
    binding = { type: "touchId", ...sealed };
  } else {
    const salt = random(32);
    const credential = await navigator.credentials.create({ signal, publicKey: {
      rp: { name: "Prompt Keeper" }, user: { id: random(32), name: "Private prompts " + id.slice(0, 8), displayName: "Prompt Keeper" },
      challenge: random(32), timeout: 60000, attestation: "none",
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      hints: ["client-device", "hybrid", "security-key"],
      extensions: { prf: { eval: { first: salt } } },
    } });
    const prf = credential?.getClientExtensionResults().prf;
    if (!prf?.enabled) throw new Error("This passkey cannot protect an encryption key. Use your password or PIN.");
    binding = { type: "passkey", credential: encode(credential.rawId), salt: encode(salt) };
    const output = prf.results?.first || await assertion(binding, signal);
    binding.wrappedKey = await seal(await deviceKey(output), raw, id + "/device");
  }
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  localStorage.setItem(bindingName(id), JSON.stringify(binding));
}
export async function unlockWithDevice(id, binding, signal) {
  if (binding.type === "touchId" && nativeDevice) {
    return dataKey(decode(await nativeDevice.postMessage({ action: "unlock", id, handle: binding.handle, peer: binding.peer, sealed: binding.sealed })));
  }
  if (binding.type !== "passkey") throw new Error("Use your password or PIN on this device.");
  const result = await assertion(binding, signal);
  return dataKey(await unseal(await deviceKey(result), binding.wrappedKey, id + "/device"));
}
export function disableDevice(id) {
  localStorage.removeItem(bindingName(id));
}
