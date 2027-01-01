import { createHash, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { HttpError, isObj, type Json } from "./util";

export const ES256 = -7;
export const RS256 = -257;
export const ALGORITHMS = [ES256, RS256];

const UP = 0x01, UV = 0x04, BE = 0x08, BS = 0x10, AT = 0x40, ED = 0x80;

export class PasskeyError extends HttpError {
  constructor(message = "The passkey couldn't be verified.", status = 400) {
    super(status, status === 401 ? "unauthorized" : "invalid_request", message);
  }
}
const fail = (m?: string): never => {
  throw new PasskeyError(m);
};

export const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const digest = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

/** Strict base64url, so one value has one spelling. */
export function bytes(v: unknown, max = 16_000): Buffer {
  if (typeof v !== "string" || !v || v.length > max * 1.4 || !/^[A-Za-z0-9_-]+$/.test(v)) return fail();
  const out = Buffer.from(v, "base64url");
  if (out.length > max || out.toString("base64url") !== v) return fail();
  return out;
}

// ---- CBOR: the definite-length subset that authenticators produce ----

type Cbor = number | string | boolean | null | Buffer | Cbor[] | Map<number | string, Cbor>;

export function decodeCbor(buf: Buffer, start = 0): { value: Cbor; end: number } {
  let at = start;
  let items = 0;
  const take = (n: number) => {
    if (n > buf.length - at) fail();
    at += n;
    return buf.subarray(at - n, at);
  };
  const item = (depth: number): Cbor => {
    if (depth > 8 || ++items > 500) fail();
    const head = take(1)[0]!;
    const major = head >> 5, info = head & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22 || info === 23) return null;
      return fail();
    }
    let n = info;
    if (info === 24) n = take(1)[0]!;
    else if (info === 25) n = take(2).readUInt16BE();
    else if (info === 26) n = take(4).readUInt32BE();
    else if (info === 27) {
      const big = take(8).readBigUInt64BE();
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) fail();
      n = Number(big);
    } else if (info > 27) fail();
    switch (major) {
      case 0: return n;
      case 1: return -1 - n;
      case 2: return Buffer.from(take(n));
      case 3:
        try {
          return new TextDecoder("utf-8", { fatal: true }).decode(take(n));
        } catch {
          return fail();
        }
      case 4: {
        if (n > 100) fail();
        return Array.from({ length: n }, () => item(depth + 1));
      }
      case 5: {
        if (n > 100) fail();
        const map = new Map<number | string, Cbor>();
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          if ((typeof k !== "number" && typeof k !== "string") || map.has(k)) return fail();
          map.set(k, item(depth + 1));
        }
        return map;
      }
      default: return fail();
    }
  };
  const value = item(0);
  return { value, end: at };
}

// ---- keys ----

export interface PublicJwk {
  kty: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
}

const keyOf = (jwk: PublicJwk): KeyObject => createPublicKey({ key: { ...jwk }, format: "jwk" });
const strip = (b: Buffer) => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  return b.subarray(i);
};

function coseKey(k: Cbor): { alg: number; jwk: PublicJwk } {
  if (!(k instanceof Map)) return fail();
  const get = (i: number) => {
    const v = k.get(i);
    return Buffer.isBuffer(v) && v.length ? v : fail();
  };
  const kty = k.get(1), alg = k.get(3);
  let jwk: PublicJwk;
  if (alg === ES256 && kty === 2 && k.get(-1) === 1) {
    const x = get(-2), y = get(-3);
    if (x.length !== 32 || y.length !== 32) fail();
    jwk = { kty: "EC", crv: "P-256", x: b64(x), y: b64(y) };
  } else if (alg === RS256 && kty === 3) {
    const n = strip(get(-1)), e = strip(get(-2));
    if (n.length > 1024 || e.length > 4) fail("This kind of passkey isn't supported.");
    jwk = { kty: "RSA", n: b64(n), e: b64(e) };
  } else return fail("This kind of passkey isn't supported. Use one that supports ES256 or RS256.");
  try {
    // Importing also checks that an EC point is on the curve.
    const key = keyOf(jwk);
    if (alg === RS256 && (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) fail();
  } catch {
    fail("This passkey's public key isn't valid or is too weak.");
  }
  return { alg: alg as number, jwk };
}

// ---- ceremonies ----

export interface Expected {
  origin: string;
  rpId: string;
}

/** The relying party for an origin. Browsers refuse passkeys on IP addresses. */
export function relyingParty(origin: string): Expected | null {
  const u = new URL(origin);
  if (/^[\d.]+$/.test(u.hostname) || u.hostname.startsWith("[")) return null;
  if (u.protocol !== "https:" && u.hostname !== "localhost") return null;
  return { origin: u.origin, rpId: u.hostname };
}

interface AuthData {
  flags: number;
  counter: number;
  credential?: { id: Buffer; alg: number; jwk: PublicJwk };
}

function authData(buf: Buffer, rpId: string, creating: boolean): AuthData {
  if (buf.length < 37) fail();
  if (!timingSafeEqual(buf.subarray(0, 32), digest(rpId))) fail("This passkey belongs to another address.");
  const flags = buf[32]!;
  if (!(flags & UP)) fail("The passkey didn't confirm that you were present.");
  if (!(flags & UV)) fail("The passkey didn't verify you. Use one protected by a fingerprint, face or PIN.");
  if (flags & BS && !(flags & BE)) fail();
  if (!!(flags & AT) !== creating) fail();
  const out: AuthData = { flags, counter: buf.readUInt32BE(33) };
  let at = 37;
  if (creating) {
    if (buf.length < at + 18) fail();
    const len = buf.readUInt16BE(at + 16);
    at += 18;
    if (!len || len > 1023 || buf.length < at + len) fail();
    const id = Buffer.from(buf.subarray(at, at + len));
    const { value, end } = decodeCbor(buf, at + len);
    at = end;
    out.credential = { id, ...coseKey(value) };
  }
  if (flags & ED) {
    const { value, end } = decodeCbor(buf, at);
    if (!(value instanceof Map)) fail();
    at = end;
  }
  if (at !== buf.length) fail();
  return out;
}

export interface ClientData {
  raw: Buffer;
  challenge: string;
}

export function response(cred: unknown): { id: string; r: Json } {
  if (!isObj(cred) || cred.type !== "public-key" || !isObj(cred.response)) return fail();
  return { id: b64(bytes(cred.id, 1023)), r: cred.response };
}

export function clientData(r: Json, type: "webauthn.create" | "webauthn.get", origin: string): ClientData {
  const raw = bytes(r.clientDataJSON, 4096);
  let c: unknown;
  try {
    c = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return fail();
  }
  if (!isObj(c) || c.type !== type || typeof c.challenge !== "string") return fail();
  if (c.origin !== origin) fail("This passkey request came from another address.");
  if (c.crossOrigin === true || c.topOrigin !== undefined) fail("Passkeys can't be used inside another site.");
  return { raw, challenge: c.challenge };
}

/** The caller has checked the challenge. Attestation is not requested, so its statement is ignored. */
export function verifyRegistration(cred: unknown, want: Expected) {
  const { id, r } = response(cred);
  const att = bytes(r.attestationObject);
  const { value, end } = decodeCbor(att);
  if (end !== att.length || !(value instanceof Map) || typeof value.get("fmt") !== "string") return fail();
  const raw = value.get("authData");
  if (!Buffer.isBuffer(raw)) return fail();
  const a = authData(raw, want.rpId, true);
  const c = a.credential!;
  if (b64(c.id) !== id) fail();
  return { credentialId: id, alg: c.alg, jwk: c.jwk, counter: a.counter, synced: !!(a.flags & BE) };
}

/** Returns the new sign counter. The caller has checked the challenge and compares the counter. */
export function verifyAssertion(r: Json, client: ClientData, key: { alg: number; jwk: PublicJwk }, want: Expected): number {
  const raw = bytes(r.authenticatorData, 4096);
  const sig = bytes(r.signature, 1024);
  const a = authData(raw, want.rpId, false);
  let ok = false;
  try {
    const k = keyOf(key.jwk);
    const fits = (key.alg === ES256 && k.asymmetricKeyType === "ec") || (key.alg === RS256 && k.asymmetricKeyType === "rsa");
    ok = fits && verify("sha256", Buffer.concat([raw, digest(client.raw)]), k, sig);
  } catch {
    ok = false;
  }
  if (!ok) fail();
  return a.counter;
}

/** Authenticators that count must go up. Synced passkeys usually report 0 forever. */
export const counterOk = (stored: number, next: number) => (stored === 0 && next === 0) || next > stored;
