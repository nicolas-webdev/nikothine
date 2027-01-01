import { randomBytes } from "node:crypto";
import { PASSWORD_MAX, PASSWORD_MIN, guessable } from "./config";
import { checkPassword, hashPassword, randomId, safeEqual, sha256 } from "./crypto";
import type { Gateway } from "./gateway";
import { MAX, type Control, type Owner, type Passkey } from "./model";
import { safeNext } from "./paths";
import type { Doc } from "./store";
import { HttpError, bad, iso, notFound, str, type Json } from "./util";
import { ALGORITHMS, PasskeyError, b64, bytes, clientData, counterOk, relyingParty, response, verifyAssertion, verifyRegistration, type Expected } from "./webauthn";

export const LINK_TTL = 60;
export const LOGIN_LIMIT = { max: 8, span: 15 * 60_000 };
/** Guesses at a password a person chose. */
export const GUESS_BUDGET = { perIp: 5, total: 20, span: 15 * 60_000, perDay: 60, v6: 48 as const };
/** Guesses from one browser that signed in before. Strangers can't use this up. */
export const DEVICE_BUDGET = { perIp: 5, total: 5, span: 15 * 60_000, perDay: 20 };
export const DEVICE_TTL = 180 * 86400;
export { PASSWORD_MIN };
const CHALLENGE_TTL = 5 * 60_000;
const KNOWN_TTL = 60_000;
/** How recently the owner must have signed in to change sign-in methods. */
export const FRESH_TTL = 15 * 60_000;

const wrongLink = () => new HttpError(401, "unauthorized", "This sign-in link has expired or was already used. Run `nikothine gateway login` again.");
const refused = (m = "That passkey wasn't accepted. Try again or use another way to sign in.") => new PasskeyError(m, 401);
const expired = () => new HttpError(400, "expired", "That took too long. Try again.");



export class Account {
  private bound: string;
  private user: string;
  private known: { has: boolean; at: number } | null = null;

  constructor(private g: Gateway) {
    // Rotating either secret retires every passkey and password added before.
    this.bound = g.keys.sign("owner-binding").slice(0, 22);
    this.user = b64(Buffer.from(g.keys.digest("webauthn-user", "owner").slice(0, 32), "hex"));
  }

  private view(c: Control): Owner | null {
    return c.owner?.bound === this.bound ? c.owner : null;
  }
  private edit(c: Control): Owner {
    if (c.owner?.bound !== this.bound) c.owner = { bound: this.bound, user: this.user, passkeys: [], password: null, links: [], spent: [], guesses: {} };
    return c.owner;
  }
  private note(c: Control) {
    this.known = { has: !!this.view(c)?.password, at: this.g.now() };
    return c;
  }
  async read() {
    return this.note(await this.g.control.read());
  }

  summary(c: Control) {
    const o = this.view(c);
    return { passkeys: o?.passkeys.length ?? 0, password: !!o?.password };
  }
  private none(c: Control) {
    const s = this.summary(c);
    return !s.passkeys && !s.password && !this.g.o.password;
  }

  // ---- the owner key ----

  // ---- known browsers ----

  /** Marks a browser that signed in. It grants nothing by itself, only a guess budget of its own. */
  device(prev?: string | null) {
    const id = this.deviceId(prev) ?? randomBytes(12).toString("base64url");
    const body = `${id}~${this.g.now() + DEVICE_TTL * 1000}`;
    return `${body}.${this.g.keys.sign(`device:${body}`)}`;
  }
  private deviceId(token?: string | null): string | null {
    const m = /^(([A-Za-z0-9_-]{16})~(\d{1,15}))\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
    if (!m || !safeEqual(m[4]!, this.g.keys.sign(`device:${m[1]}`)) || !(Number(m[3]) > this.g.now())) return null;
    return m[2]!;
  }

  /** Whether to suggest a passkey after a password sign-in. */
  async wantsPasskey() {
    return !!this.g.o.password && !this.summary(await this.g.control.recent().then((r) => r.value)).passkeys;
  }

  private guard(ip: string) {
    this.g.limiter.guard("login", ip, LOGIN_LIMIT.max, LOGIN_LIMIT.span);
  }
  private miss(ip: string) {
    try {
      this.g.limiter.soft("login", ip, LOGIN_LIMIT.max, LOGIN_LIMIT.span);
    } catch {
      // A parallel attempt filled the window; the next one is refused.
    }
  }
  private isKey(v: unknown) {
    const key = this.g.o.adminPassword;
    return !!key && typeof v === "string" && safeEqual(v, key);
  }
  private isChosen(v: string) {
    const pw = this.g.o.password;
    return !!pw && safeEqual(v.normalize("NFKC"), pw.normalize("NFKC"));
  }

  /** Checks the password field, which takes the owner key or the personal password. Returns the session epoch. */
  async login(given: unknown, from: string, cookie?: string | null): Promise<number> {
    const device = this.deviceId(cookie);
    const ip = device ? `device:${device}` : from;
    if (this.g.limiter.recheck) {
      try {
        this.guard(ip);
      } catch (e) {
        if (!(await this.unlocked())) throw e;
      }
    }
    this.guard(ip);
    // The owner key is checked first, so guessing at the personal password can't lock out recovery.
    if (this.isKey(given)) {
      this.g.limiter.reset("login", ip);
      return (await this.read()).epoch;
    }
    let epoch: number | null;
    try {
      epoch = await this.personal(given, ip, !!device);
    } catch (e) {
      if (e instanceof HttpError && e.status === 429) this.miss(ip);
      throw e;
    }
    if (epoch === null) {
      this.miss(ip);
      throw new HttpError(401, "unauthorized", "Wrong password.");
    }
    this.g.limiter.reset("login", ip);
    return epoch;
  }

  private pepper(pw: string) {
    return this.g.keys.digest("password", pw.normalize("NFKC"));
  }

  private seenUnlock: number | null = null;
  /** Notices that `unlock` ran in another process. */
  private async unlocked() {
    const n = (await this.g.control.read()).owner?.unlocks ?? 0;
    const changed = n !== (this.seenUnlock ?? 0);
    this.seenUnlock = n;
    if (changed) for (const b of ["login", "guess"]) this.g.limiter.forget(b);
    return changed;
  }

  private async personal(given: unknown, ip: string, device: boolean): Promise<number | null> {
    if (typeof given !== "string" || given.length > PASSWORD_MAX * 2 || [...given].length < PASSWORD_MIN) return null;
    const chosen = !!this.g.o.password;
    // Without a personal password, wrong guesses stay away from storage.
    if (!chosen && this.known && !this.known.has && this.g.now() - this.known.at < KNOWN_TTL) return null;
    const budget = device ? this.g.limiter.budget("guess", ip, DEVICE_BUDGET, ip) : this.g.limiter.budget("guess", ip, GUESS_BUDGET);
    const locked = (e: unknown): never => {
      if (!(e instanceof HttpError) || e.status !== 429) throw e;
      throw new HttpError(429, "rate_limited", this.g.o.adminPassword
        ? "Too many wrong passwords. Use a passkey, run `nikothine gateway login`, or try again later."
        : device ? "Too many wrong passwords. Use a passkey or try again later."
        : "Too many wrong passwords. Use a passkey, sign in from a browser you've used before, or try again later.", e.headers);
    };
    if (!chosen && !this.view(await this.read())?.password) return null;
    try {
      budget.admit();
    } catch (e) {
      if (this.g.limiter.recheck && (await this.unlocked())) budget.admit();
      else locked(e);
    }
    // Charged before the check, so parallel guesses can't exceed the budget.
    const charged = await this.g.control.update((c, tx) => {
      const o = chosen ? this.edit(c) : this.view(c);
      if (!o || (!chosen && !o.password)) return tx.skip(), null;
      try {
        budget.charge(o.guesses);
      } catch (e) {
        locked(e);
      }
      return { hash: o.password?.hash ?? null, unlocks: o.unlocks ?? 0 };
    });
    if (!charged) return null;
    if (this.seenUnlock !== null && charged.unlocks !== this.seenUnlock) this.g.limiter.forget("guess");
    this.seenUnlock = charged.unlocks;
    const { hash } = charged;
    const viaEnv = this.isChosen(given);
    if (!viaEnv && (!hash || !(await checkPassword(this.pepper(given), hash)))) return null;
    budget.forgive();
    return this.g.control.update((c, tx) => {
      const o = this.view(c);
      if (!o || (!viaEnv && o.password?.hash !== hash)) return tx.skip(), null;
      budget.refund(o.guesses);
      return c.epoch;
    });
  }

  // ---- sign-in links ----

  private linkTag(body: string) {
    return this.g.keys.sign(`link:${body}`);
  }

  async mintLink(body: Json, ip: string, self: string) {
    this.guard(ip);
    if (!this.isKey(body.key)) {
      this.miss(ip);
      throw new HttpError(401, "unauthorized", this.g.o.adminPassword ? "Wrong owner key." : "This gateway has no owner key. Open it in a browser and sign in with its password.");
    }
    this.g.limiter.reset("login", ip);
    const next = body.next === undefined || body.next === null ? "/" : safeNext(body.next);
    if (!next) throw bad("next must be a page of the dashboard, such as /approvals or /pair?code=ABCD-EFGH.");
    const origin = this.g.dashboard(self);
    const expiresAt = this.g.now() + LINK_TTL * 1000;
    const raw = `${randomBytes(32).toString("base64url")}${expiresAt.toString(36).padStart(9, "0")}`;
    const ticket = `${raw}${this.linkTag(raw)}`;
    await this.g.control.update((c) => {
      const o = this.edit(c);
      const now = this.g.now();
      o.links = [...o.links.filter((l) => l.expiresAt > now), { hash: sha256(ticket), origin, next, expiresAt }].slice(-MAX.links);
    });
    // Vouches for the other addresses of this gateway, so a client can tell them from a stranger's.
    const origins = [...new Set([origin, this.g.origin, this.g.o.mcpOrigin, self, ...(this.g.o.aliases ?? [])].filter((o): o is string => !!o))];
    return { url: `${origin}/signin#${ticket}`, expires_in: LINK_TTL, origins };
  }

  async redeem(ticket: unknown, ip: string, origin: string) {
    this.g.limiter.guard("link", ip, 20, LOGIN_LIMIT.span);
    const no = (): never => {
      this.g.limiter.soft("link", ip, 20, LOGIN_LIMIT.span);
      throw wrongLink();
    };
    // Forged and expired tickets are refused before storage is read.
    if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{95}$/.test(ticket)) return no();
    const raw = ticket.slice(0, 52);
    if (!safeEqual(ticket.slice(52), this.linkTag(raw)) || !(parseInt(raw.slice(43), 36) > this.g.now())) return no();
    const hash = sha256(ticket);
    const out = await this.g.control.update((c, tx) => {
      const o = this.view(c);
      const now = this.g.now();
      const l = o?.links.find((x) => x.hash === hash);
      if (!o || !l || l.expiresAt <= now || l.origin !== origin) return tx.skip(), null;
      o.links = o.links.filter((x) => x !== l && x.expiresAt > now);
      return { epoch: c.epoch, next: safeNext(l.next) ?? "/", setup: this.none(c) };
    });
    return out ?? no();
  }

  /** Ends every session and voids unused links. */
  async signOutEverywhere() {
    await this.g.control.update((c) => {
      c.epoch++;
      if (c.owner) c.owner.links = [];
    });
  }

  // ---- WebAuthn challenges: signed, so asking for one writes nothing ----

  private challenge(purpose: string, origin: string, bind = "") {
    const raw = Buffer.concat([randomBytes(16), Buffer.alloc(6)]);
    raw.writeUIntBE(this.g.now() + CHALLENGE_TTL, 16, 6);
    return b64(Buffer.concat([raw, this.challengeTag(purpose, origin, bind, raw)]));
  }
  private challengeTag(purpose: string, origin: string, bind: string, raw: Buffer) {
    return Buffer.from(this.g.keys.sign(`webauthn:${purpose}:${origin}:${bind}:${b64(raw)}`), "base64url");
  }
  private checkChallenge(ch: string, purpose: string, origin: string, bind = "") {
    let buf: Buffer;
    try {
      buf = bytes(ch, 54);
    } catch {
      throw expired();
    }
    if (buf.length !== 54) throw expired();
    const raw = buf.subarray(0, 22);
    if (!safeEqual(b64(buf.subarray(22)), b64(this.challengeTag(purpose, origin, bind, raw)))) throw expired();
    const expiresAt = raw.readUIntBE(16, 6);
    if (expiresAt <= this.g.now()) throw expired();
    return { id: b64(raw.subarray(0, 16)), expiresAt };
  }
  private spend(o: Owner, ch: { id: string; expiresAt: number }) {
    const now = this.g.now();
    o.spent = o.spent.filter((s) => s.expiresAt > now);
    if (ch.expiresAt <= now || o.spent.some((s) => s.id === ch.id)) throw expired();
    if (o.spent.length >= MAX.spent) throw new HttpError(429, "rate_limited", "Too many attempts. Try again later.", { "retry-after": "60" });
    o.spent.push(ch);
  }

  private rp(origin: string): Expected {
    const rp = relyingParty(origin);
    if (!rp) throw bad("Passkeys need a host name, not an IP address.");
    return rp;
  }

  loginOptions(ip: string, origin: string) {
    this.g.limiter.soft("passkey-options", ip, 30, 60_000);
    const rp = this.rp(origin);
    return { challenge: this.challenge("get", origin), rpId: rp.rpId, timeout: CHALLENGE_TTL, userVerification: "required", allowCredentials: [] };
  }

  async passkeyLogin(body: Json, ip: string, origin: string): Promise<number> {
    this.g.limiter.guard("passkey", ip, 20, LOGIN_LIMIT.span);
    try {
      const rp = this.rp(origin);
      const { id, r } = response(body.credential);
      const client = clientData(r, "webauthn.get", origin);
      const ch = this.checkChallenge(client.challenge, "get", origin);
      if (r.userHandle !== undefined && r.userHandle !== null && r.userHandle !== this.user) throw refused();
      const key = this.view(await this.read())?.passkeys.find((k) => k.credentialId === id && k.rpId === rp.rpId);
      if (!key) throw refused("This passkey isn't registered here. Use another way to sign in.");
      const counter = verifyAssertion(r, client, key, rp);
      return await this.g.control.update((c) => {
        const o = this.view(c);
        const k = o?.passkeys.find((x) => x.id === key.id);
        if (!o || !k) throw refused();
        if (!counterOk(k.counter, counter)) throw refused("This passkey's counter went backwards, which can mean it was copied. Sign in another way and replace it.");
        this.spend(o, ch);
        k.counter = counter;
        k.usedAt = iso(this.g.now());
        return c.epoch;
      });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      this.g.limiter.soft("passkey", ip, 20, LOGIN_LIMIT.span);
      throw e instanceof PasskeyError ? refused(e.message === "The passkey couldn't be verified." ? undefined : e.message) : e;
    }
  }

  // ---- management ----

  private describe(c: Control, origin: string, freshUntil: number) {
    const o = this.view(c);
    const rp = relyingParty(origin);
    return {
      rpId: rp?.rpId ?? null,
      passkeys: (o?.passkeys ?? []).map((k) => ({ id: k.id, name: k.name, domain: k.rpId, here: k.rpId === rp?.rpId, synced: k.synced, createdAt: k.createdAt, usedAt: k.usedAt })),
      password: o?.password ? { setAt: o.password.setAt } : null,
      freshUntil: iso(freshUntil),
      minPassword: PASSWORD_MIN,
      configured: { password: !!this.g.o.password, ownerKey: !!this.g.o.adminPassword },
    };
  }

  private checkNew(v: unknown): string {
    if (typeof v !== "string") throw bad("Enter a password.");
    const len = [...v].length;
    if (len < PASSWORD_MIN) throw bad(`Use at least ${PASSWORD_MIN} characters.`);
    if (len > PASSWORD_MAX) throw bad(`Use at most ${PASSWORD_MAX} characters.`);
    if (this.isKey(v) || safeEqual(v, this.g.o.secret)) throw bad("Choose a password of your own, not one of the gateway's secrets.");
    if (this.isChosen(v)) throw bad("That is already the password this gateway was deployed with.");
    if (guessable(v))
      throw bad("That password is too easy to guess. Try a few unrelated words.");
    return v;
  }

  /** `epoch` in the result asks for a renewed session, because the others were ended. */
  async manage(method: string, path: string[], body: Json, s: { session: string; epoch: number; freshUntil: number; origin: string }): Promise<{ body: Json; epoch?: number }> {
    const route = `${method} ${path[0] === "passkeys" && path.length === 2 && method === "DELETE" ? "passkeys/:id" : path.join("/")}`;
    if (route === "GET ") return { body: this.describe(await this.read(), s.origin, s.freshUntil) };
    const known = ["POST passkeys/options", "POST passkeys", "DELETE passkeys/:id", "PUT password", "DELETE password"];
    if (!known.includes(route)) throw notFound();
    if (this.g.now() >= s.freshUntil) throw new HttpError(403, "reauth", "Confirm it's you before changing how you sign in.");

    const change = async (fn: (o: Owner, c: Control) => void, endOthers = false) => {
      const c = await this.g.control.update((c) => {
        if (c.epoch !== s.epoch) throw new HttpError(401, "unauthorized", "Sign in to continue.");
        const o = this.edit(c);
        fn(o, c);
        if (endOthers) {
          c.epoch++;
          o.links = [];
        }
        return c;
      });
      this.note(c);
      return { body: this.describe(c, s.origin, s.freshUntil), ...(endOthers ? { epoch: c.epoch } : {}) };
    };

    switch (route) {
      case "POST passkeys/options": {
        const rp = this.rp(s.origin);
        const keys = this.view(await this.read())?.passkeys ?? [];
        if (keys.length >= MAX.passkeys) throw bad(`At most ${MAX.passkeys} passkeys are supported. Remove one first.`);
        return {
          body: {
            challenge: this.challenge("create", s.origin, s.session),
            rp: { id: rp.rpId, name: "nikothine gateway" },
            user: { id: this.user, name: `owner@${rp.rpId}`, displayName: "nikothine gateway owner" },
            pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: "public-key", alg })),
            timeout: CHALLENGE_TTL,
            attestation: "none",
            authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
            excludeCredentials: keys.filter((k) => k.rpId === rp.rpId).map((k) => ({ type: "public-key", id: k.credentialId })),
          },
        };
      }
      case "POST passkeys": {
        const rp = this.rp(s.origin);
        const name = str(body.name ?? "Passkey", "Name", 60);
        const { r } = response(body.credential);
        const ch = this.checkChallenge(clientData(r, "webauthn.create", s.origin).challenge, "create", s.origin, s.session);
        const k = verifyRegistration(body.credential, rp);
        return change((o) => {
          this.spend(o, ch);
          if (o.passkeys.length >= MAX.passkeys) throw bad(`At most ${MAX.passkeys} passkeys are supported. Remove one first.`);
          if (o.passkeys.some((x) => x.credentialId === k.credentialId)) throw new HttpError(409, "conflict", "This passkey is already added.");
          const p: Passkey = { id: randomId("pk"), name, rpId: rp.rpId, ...k, createdAt: iso(this.g.now()), usedAt: null };
          o.passkeys.push(p);
        });
      }
      case "DELETE passkeys/:id":
        return change((o) => {
          const left = o.passkeys.filter((k) => k.id !== path[1]);
          if (left.length === o.passkeys.length) throw notFound("Unknown passkey.");
          o.passkeys = left;
        }, true);
      case "PUT password": {
        const hash = await hashPassword(this.pepper(this.checkNew(body.password)), this.g.o.scrypt);
        const had = !!this.view(await this.read())?.password;
        return change((o) => {
          if (!!o.password !== had) throw new HttpError(409, "conflict", "The password was changed somewhere else. Reload and try again.");
          o.password = { hash, setAt: iso(this.g.now()) };
          if (!this.g.o.password) o.guesses = {};
        }, had);
      }
      default:
        return change((o) => {
          if (!o.password) throw notFound("No password is set.");
          o.password = null;
          if (!this.g.o.password) o.guesses = {};
        }, true);
    }
  }

  /** Only for the demo data of the local dev server. */
  seed(c: Control, passkeys: Passkey[]) {
    this.edit(c).passkeys = passkeys;
  }
}

/** Lifts every lockout from wrong passwords. For the local command of a self-hosted gateway. */
export async function unlock(control: Doc<Control>) {
  return control.update((c, tx) => {
    if (!c.owner) return tx.skip(), false;
    const had = Object.values(c.owner.guesses).some((w) => w.count > 0);
    c.owner.guesses = {};
    c.owner.unlocks = (c.owner.unlocks ?? 0) + 1;
    return had;
  });
}
