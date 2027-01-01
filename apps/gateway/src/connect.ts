import {
  ConnectError, ConnectorInstallationRequiredError, NoValidTokenError, UserAuthorizationRequiredError,
  deleteTokenCacheEntry, getToken, startAuthorization, type ConnectTokenParams,
} from "@vercel/connect";
import type { Auth } from "./model";
import { clip } from "./util";

export type ConnectAuth = Extract<Auth, { kind: "vercel-connect" }>;

export class NeedsAuthError extends Error {}

/** Vercel Connect refused. `detail` is safe to show the owner. */
export class ConnectFailure extends Error {
  constructor(readonly detail: string | null, readonly scopesRefused = false) {
    super(detail ?? "Vercel Connect failed.");
  }
}

/** Vercel's own wording, without raw bodies or anything that looks like a credential. */
export function connectDetail(message: string, status?: number): string | null {
  let s = message.slice(0, 2000);
  // Without a structured message the SDK appends the raw response body.
  const raw = /^(Failed to [a-z ]+: \d{3})/.exec(s);
  if (raw) return raw[1]!;
  s = s
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(/((?:token|secret|password|passwd|key|code|authorization|assertion|verifier)["']?\s*[=:]\s*["']?)[^\s"'&,;}]+/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+@/gi, "$1")
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, "$1")
    .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]*)?/g, "[redacted]")
    .replace(/\b(ya29\.|xox[a-z]-|gh[pousr]_|github_pat_|sk[-_]|vc[a-z]_|GOCSPX-|1\/\/)[\w.\-\/+=]+/g, "[redacted]")
    .replace(/[A-Za-z0-9_\-+=]{24,}/g, (m) => (/\d/.test(m) && /[A-Za-z]/.test(m) ? "[redacted]" : m))
    .replace(/\s+/g, " ").trim();
  if (!s) return null;
  s = clip(s, 240);
  return status && !s.includes(String(status)) ? `${s} (HTTP ${status})` : s;
}

export function connectFailure(e: unknown): unknown {
  if (!(e instanceof ConnectError)) return e;
  const refused = (e.status === undefined || e.status === 403 || e.status === 400) && /not allowed for this google child connector/i.test(e.message);
  return new ConnectFailure(connectDetail(e.message, e.status), refused);
}

export interface ConnectProvider {
  token(auth: ConnectAuth, force?: boolean): Promise<string>;
  authorize(auth: ConnectAuth, callbackUrl: string): Promise<string>;
  forget(auth: ConnectAuth): void;
}

export const CONNECT_SUBJECT = "owner";

/** One shape for every call, so the SDK's token cache is shared. */
export function connectParams(auth: ConnectAuth): ConnectTokenParams {
  return {
    subject: auth.subject === "app" ? { type: "app" } : { type: "user", id: CONNECT_SUBJECT },
    ...(auth.scopes.length ? { scopes: [...auth.scopes].sort() } : {}),
  };
}

export const vercelConnect: ConnectProvider = {
  async token(auth, force) {
    try {
      // getToken serves from the SDK's in-process cache until shortly before expiry.
      return await getToken(auth.connector, connectParams(auth), force ? { forceRefresh: true } : undefined);
    } catch (e) {
      if (e instanceof UserAuthorizationRequiredError || e instanceof NoValidTokenError || e instanceof ConnectorInstallationRequiredError)
        throw new NeedsAuthError();
      throw connectFailure(e);
    }
  },
  async authorize(auth, callbackUrl) {
    try {
      const { url } = await startAuthorization(auth.connector, connectParams(auth), { callbackUrl });
      return url;
    } catch (e) {
      throw connectFailure(e);
    }
  },
  forget(auth) {
    deleteTokenCacheEntry(auth.connector, connectParams(auth));
  },
};
