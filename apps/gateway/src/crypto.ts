import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual } from "node:crypto";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomId = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;

export function safeEqual(a: string, b: string) {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export function pairingCode() {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${part()}-${part()}`;
}

export class Keys {
  private enc: Buffer;
  private mac: Buffer;
  private session: Buffer;

  /** `binding` replaces the admin password in the session key when a chosen password is in use. */
  constructor(secret: string, adminPassword: string, binding?: string) {
    const derive = (info: string) => Buffer.from(hkdfSync("sha256", secret, "nikothine-gateway", info, 32));
    this.enc = derive("encrypt-v1");
    this.mac = derive("mac-v1");
    // Changing the admin password invalidates every session.
    this.session = derive(binding ? `session-v2:${binding}` : `session-v1:${sha256(adminPassword)}`);
  }

  /** AES-256-GCM. `context` binds the ciphertext to where it is stored. */
  encrypt(plain: string, context: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.enc, iv);
    c.setAAD(Buffer.from(context));
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv, c.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
  }

  decrypt(sealed: string, context: string): string {
    const [v, iv, tag, body] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("bad ciphertext");
    const d = createDecipheriv("aes-256-gcm", this.enc, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    d.setAAD(Buffer.from(context));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  }

  digest(purpose: string, data: string) {
    return createHmac("sha256", this.mac).update(`${purpose}\0${data}`).digest("hex");
  }

  private tag(purpose: string, data: string) {
    return createHmac("sha256", this.mac).update(`${purpose}\0${data}`).digest("base64url");
  }

  /** 256 random bits plus a tag, so forged values are refused before any storage read. */
  mint(prefix: string, purpose: string, bytes = 32) {
    const body = `${prefix}${randomBytes(bytes).toString("base64url")}`;
    return `${body}.${this.tag(purpose, body)}`;
  }

  genuine(value: string, prefix: string, purpose: string) {
    const i = value.indexOf(".");
    if (i < 0 || !value.startsWith(prefix)) return false;
    return safeEqual(value.slice(i + 1), this.tag(purpose, value.slice(0, i)));
  }

  /** A tagged, readable value. */
  seal(prefix: string, purpose: string, payload: string) {
    const body = `${prefix}${payload}`;
    return `${body}.${this.tag(purpose, body)}`;
  }

  sign(data: string) {
    return createHmac("sha256", this.session).update(data).digest("base64url");
  }
}

/** scrypt cost. N = 2^16, r = 8, p = 2 is one of OWASP's recommended settings. */
export interface ScryptCost { N: number; r: number; p: number }
export const SCRYPT: ScryptCost = { N: 2 ** 16, r: 8, p: 2 };

const derive = (secret: string, salt: Buffer, { N, r, p }: ScryptCost) =>
  new Promise<Buffer>((ok, no) => scrypt(secret, salt, 32, { N, r, p, maxmem: 256 * N * r + 32 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(secret: string, cost: ScryptCost = SCRYPT) {
  const salt = randomBytes(16);
  const k = await derive(secret, salt, cost);
  return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64url"), k.toString("base64url")].join("$");
}

export async function checkPassword(secret: string, stored: string) {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  const cost = { N: Number(n), r: Number(r), p: Number(p) };
  if (kind !== "scrypt" || !salt || !hash || !(cost.N >= 2 && cost.N <= 2 ** 18 && cost.r >= 1 && cost.r <= 16 && cost.p >= 1 && cost.p <= 8)) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await derive(secret, Buffer.from(salt, "base64url"), cost);
  return want.length === got.length && timingSafeEqual(want, got);
}

const bindingInput = (secret: string, admin: string | undefined, password: string) => ({
  salt: createHmac("sha256", secret).update("binding-v1").digest(),
  input: JSON.stringify([admin ?? null, password.normalize("NFKC")]),
});

/**
 * Ties sessions and sign-in methods to the configured passwords, so changing one retires them.
 * A fingerprint of it is stored next to a generated secret, so it is slow to compute.
 */
export async function passwordBinding(secret: string, admin: string | undefined, password: string, cost: ScryptCost = SCRYPT) {
  const { salt, input } = bindingInput(secret, admin, password);
  return (await derive(input, salt, cost)).toString("base64url");
}

export function passwordBindingSync(secret: string, admin: string | undefined, password: string, { N, r, p }: ScryptCost = SCRYPT) {
  const { salt, input } = bindingInput(secret, admin, password);
  return scryptSync(input, salt, 32, { N, r, p, maxmem: 256 * N * r + 32 * 1024 * 1024 }).toString("base64url");
}
