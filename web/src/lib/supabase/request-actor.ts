import type { SessionActor } from "@/lib/auth";

// This is an internal request header, never a response header or a shared cache.
// Middleware replaces incoming values. A MAC, short lifetime and cookie binding
// also protect routes that intentionally bypass middleware.
export const REQUEST_ACTOR_HEADER = "x-central7-request-actor";
type Cookies = { name: string; value: string }[];
const encoder = new TextEncoder();
let cachedKey: { secret: string; key: Promise<CryptoKey> } | undefined;
function signingKey() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || secret.startsWith("REPLACE_ME")) return null;
  if (cachedKey?.secret !== secret) cachedKey = { secret, key: crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) };
  return cachedKey.key;
}
function encode(bytes: Uint8Array) { return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join("")); }
function decode(value: string) { return Uint8Array.from(atob(value), byte => byte.charCodeAt(0)); }
async function cookieBinding(cookies: Cookies) {
  const session = cookies.filter(cookie => cookie.name.startsWith("sb-")).sort((a, b) => a.name.localeCompare(b.name));
  return encode(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(session)))));
}
export async function signRequestActor(actor: SessionActor, cookies: Cookies, now = Date.now()): Promise<string | null> {
  const key = signingKey();
  if (!key) return null;
  const payload = encode(encoder.encode(JSON.stringify({ actor, at: now, binding: await cookieBinding(cookies) })));
  const signature = await crypto.subtle.sign("HMAC", await key, encoder.encode(`central7-request-actor-v1:${payload}`));
  return `${payload}.${encode(new Uint8Array(signature))}`;
}
export async function readRequestActor(value: string | null, cookies: Cookies, now = Date.now()): Promise<SessionActor | null> {
  const key = signingKey();
  if (!key || !value || value.length > 16000) return null;
  try {
    const [payload, signature, extra] = value.split(".");
    if (!payload || !signature || extra) return null;
    if (!await crypto.subtle.verify("HMAC", await key, decode(signature), encoder.encode(`central7-request-actor-v1:${payload}`))) return null;
    const data = JSON.parse(new TextDecoder().decode(decode(payload)));
    if (!Number.isFinite(data.at) || data.at > now + 1000 || now - data.at > 15000 || data.binding !== await cookieBinding(cookies)) return null;
    if (!["none", "staff", "agent"].includes(data.actor?.kind)) return null;
    return data.actor as SessionActor;
  } catch { return null; }
}
