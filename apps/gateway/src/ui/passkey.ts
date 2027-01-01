export const passkeysWork = () => typeof PublicKeyCredential !== "undefined" && !!navigator.credentials && !/^[\d.]+$|^\[/.test(location.hostname);

const enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const ids = (l: { id: string }[] = []) => l.map((c) => ({ type: "public-key" as const, id: dec(c.id) }));

function explain(e: unknown, creating: boolean): Error {
  const name = (e as Error).name;
  if (name === "NotAllowedError" || name === "AbortError")
    return new Error(creating ? "No passkey was added. The request was cancelled or timed out." : "No passkey was used. If you haven't added one yet, sign in another way and add it under Account.");
  if (name === "InvalidStateError") return new Error("This device already has a passkey for this gateway.");
  if (name === "SecurityError") return new Error("Passkeys don't work on this address.");
  return new Error("Your browser couldn't use a passkey. Try another way to sign in.");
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
  return "Passkey";
}
