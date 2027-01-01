// Standards-based Web Push (RFC 8291, RFC 8188 and RFC 8292).
// No persistent key or device data is bundled.
const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(s);
export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
export function b64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function from64(s, length) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]+$/.test(s) || s.length > 200) throw new Error("Invalid key");
  const raw = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), (x) => x.charCodeAt(0));
  if ((length !== undefined && raw.length !== length) || b64(raw) !== s) throw new Error("Invalid key");
  return raw;
}
export async function sha(s) { return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(s)))); }
export async function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = from64(await sha(a), 32), y = from64(await sha(b), 32);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
export function validEndpoint(s) {
  if (typeof s !== "string" || s.length > 2048) return false;
  try {
    const u = new URL(s), h = u.hostname;
    const allowed = h.endsWith(".push.apple.com") || h === "fcm.googleapis.com" || h === "updates.push.services.mozilla.com";
    return allowed && u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash && u.pathname.length > 1;
  } catch { return false; }
}
export function publicVapid(jwk) {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256") throw new Error("Invalid VAPID key");
  from64(jwk.d, 32);
  return b64(concat(Uint8Array.of(4), from64(jwk.x, 32), from64(jwk.y, 32)));
}
export async function vapid(jwk, endpoint, subject, now = Date.now()) {
  if (!validEndpoint(endpoint)) throw new Error("Invalid endpoint");
  const token = [b64(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" }))), b64(utf8(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: subject,
  })))].join(".");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(token)));
  if (signature.length !== 64) throw new Error("Unexpected ES256 signature");
  return "vapid t=" + token + "." + b64(signature) + ", k=" + publicVapid(jwk);
}
async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}
export async function validateKeys(keys) {
  const client = from64(keys?.p256dh, 65);
  if (client[0] !== 4) throw new Error("Invalid public key");
  from64(keys?.auth, 16);
  await crypto.subtle.importKey("raw", client, { name: "ECDH", namedCurve: "P-256" }, false, []);
}
export async function encryptPush(keys, payload, options = {}) {
  const client = from64(keys.p256dh, 65), auth = from64(keys.auth, 16);
  if (client[0] !== 4) throw new Error("Invalid public key");
  const peer = await crypto.subtle.importKey("raw", client, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const pair = options.pair || await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const server = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256));
  const ikm = await hkdf(shared, auth, concat(utf8("WebPush: info"), Uint8Array.of(0), client, server), 32);
  const salt = options.salt || crypto.getRandomValues(new Uint8Array(16));
  if (salt.length !== 16) throw new Error("Invalid salt");
  const cek = await hkdf(ikm, salt, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, utf8("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const clear = concat(utf8(payload), Uint8Array.of(2));
  if (clear.length + 16 + 86 > 4096) throw new Error("Payload too large");
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, key, clear));
  return concat(salt, Uint8Array.of(0, 0, 16, 0, 65), server, ciphertext);
}
export async function sendPush(subscription, jwk, subject, kind, transport = fetch) {
  const endpoint = subscription.endpoint;
  if (!validEndpoint(endpoint) || !["test", "reminder"].includes(kind)) throw new Error("Invalid push request");
  const [authorization, body] = await Promise.all([
    vapid(jwk, endpoint, subject),
    encryptPush({ p256dh: subscription.p256dh, auth: subscription.auth }, JSON.stringify({ kind })),
  ]);
  const response = await transport(endpoint, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(15000), body,
    headers: {
      Authorization: authorization, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      TTL: kind === "test" ? "120" : "300", Urgency: "normal",
    },
  });
  return response.status;
}
