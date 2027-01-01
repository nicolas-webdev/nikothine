import { m } from "../i18n";

export const passkeysWork = () => typeof PublicKeyCredential !== "undefined" && !!navigator.credentials && !/^[\d.]+$|^\[/.test(location.hostname);

const enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const ids = (l: { id: string }[] = []) => l.map((c) => ({ type: "public-key" as const, id: dec(c.id) }));

function explain(e: unknown, creating: boolean): Error {
  const name = (e as Error).name;
  if (name === "NotAllowedError" || name === "AbortError")
    return new Error(creating ? m.passkey.notAdded : m.passkey.notUsed);
  if (name === "InvalidStateError") return new Error(m.passkey.exists);
  if (name === "SecurityError") return new Error(m.passkey.address);
  return new Error(m.passkey.failed);
}

export async function createPasskey(o: any) {
  let c: PublicKeyCredential | null;
  try {
    c = (await navigator.credentials.create({ publicKey: { ...o, challenge: dec(o.challenge), user: { ...o.user, id: dec(o.user.id) }, excludeCredentials: ids(o.excludeCredentials) } })) as PublicKeyCredential | null;
  } catch (e) {
    throw explain(e, true);
  }
  if (!c) throw explain(new DOMException("", "NotAllowedError"), true);
  const r = c.response as AuthenticatorAttestationResponse;
  return { id: enc(c.rawId), type: c.type, response: { clientDataJSON: enc(r.clientDataJSON), attestationObject: enc(r.attestationObject) } };
}

export async function getPasskey(o: any) {
  let c: PublicKeyCredential | null;
  try {
    c = (await navigator.credentials.get({ publicKey: { ...o, challenge: dec(o.challenge), allowCredentials: ids(o.allowCredentials) } })) as PublicKeyCredential | null;
  } catch (e) {
    throw explain(e, false);
  }
  if (!c) throw explain(new DOMException("", "NotAllowedError"), false);
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: enc(c.rawId), type: c.type,
    response: { clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature), userHandle: r.userHandle ? enc(r.userHandle) : null },
  };
}

export function deviceName(ua = navigator.userAgent) {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Linux/.test(ua)) return "Linux";
  return m.passkey.defaultName;
}
