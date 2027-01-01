import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

type C = number | string | Buffer | C[] | Map<number | string, C>;
function head(major: number, n: number) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}
export function cbor(v: C): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const raw = (s: string) => Buffer.from(s, "base64url");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();

export interface Tweak { origin?: string; rpId?: string; challenge?: string; type?: string; flags?: number; counter?: number; crossOrigin?: boolean; tamper?: boolean; userHandle?: string; cose?: Map<number | string, C> }

/** A software passkey. */
export function authenticator(origin: string, alg: "ES256" | "RS256" = "ES256", bits = 2048) {
  const { privateKey, publicKey } = alg === "ES256" ? generateKeyPairSync("ec", { namedCurve: "P-256" }) : generateKeyPairSync("rsa", { modulusLength: bits });
  const jwk = publicKey.export({ format: "jwk" });
  const cose: Map<number | string, C> = alg === "ES256"
    ? new Map<number, C>([[1, 2], [3, -7], [-1, 1], [-2, raw(jwk.x!)], [-3, raw(jwk.y!)]])
    : new Map<number, C>([[1, 3], [3, -257], [-1, raw(jwk.n!)], [-2, raw(jwk.e!)]]);
  const a = { id: randomBytes(20), counter: 0, step: 1, user: "", key: privateKey as KeyObject };

  const client = (type: string, o: any, t: Tweak) =>
    Buffer.from(JSON.stringify({ type: t.type ?? type, challenge: t.challenge ?? o.challenge, origin: t.origin ?? origin, crossOrigin: t.crossOrigin ?? false }));
  const data = (rpId: string, flags: number, t: Tweak, extra = Buffer.alloc(0)) => {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(t.counter ?? a.counter);
    return Buffer.concat([sha(t.rpId ?? rpId), Buffer.from([t.flags ?? flags]), n, extra]);
  };

  return Object.assign(a, {
    create(o: any, t: Tweak = {}) {
      a.user = o.user.id;
      const len = Buffer.from([a.id.length >> 8, a.id.length & 255]);
      const authData = data(o.rp.id, 0x45, t, Buffer.concat([Buffer.alloc(16), len, a.id, cbor(t.cose ?? cose)]));
      const att = cbor(new Map<string, C>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return { id: b64(a.id), type: "public-key", response: { clientDataJSON: b64(client("webauthn.create", o, t)), attestationObject: b64(att) } };
    },
    get(o: any, t: Tweak = {}) {
      a.counter += a.step;
      const c = client("webauthn.get", o, t);
      const d = data(o.rpId, 0x05, t);
      const sig = sign("sha256", Buffer.concat([d, sha(c)]), a.key);
      if (t.tamper) sig[sig.length - 1]! ^= 1;
      return { id: b64(a.id), type: "public-key", response: { clientDataJSON: b64(c), authenticatorData: b64(d), signature: b64(sig), userHandle: t.userHandle ?? a.user } };
    },
  });
}
