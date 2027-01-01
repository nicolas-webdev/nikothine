import { randomBytes } from "node:crypto";
import { closedResponse, createApp, type Assets, type Handler } from "./app";
import { ConfigError, configProblems, deriveTarget, isPreview, loadConfig, type Config, type ConfigProblem } from "./config";
import type { ConnectProvider } from "./connect";
import { passwordBinding, type ScryptCost } from "./crypto";
import type { GatewayOptions } from "./gateway";
import type { Transport } from "./net";
import type { Store } from "./store";
import { isObj } from "./util";

export const SECRET_KEY = "secret.json";

const refuse = (problem: string, fix: string) => new ConfigError(problem, { name: "GATEWAY_SECRET", problem, fix });

function stored(body: string): string {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {}
  if (isObj(v) && typeof v.secret === "string" && v.secret.length >= 43) return v.secret;
  throw refuse("The secret kept in this gateway's storage can't be read.", "Restore secret.json in the storage from a backup. The gateway won't replace it, because that would make stored credentials unreadable.");
}

/**
 * The secret that encrypts stored credentials. Without GATEWAY_SECRET one is created on first
 * boot. Creating it is a compare-and-swap, so instances starting together agree on one value.
 */
export async function resolveSecret(store: Store, given?: string): Promise<string> {
  const have = await store.get(SECRET_KEY);
  if (given) {
    // An operator who adds GATEWAY_SECRET later would otherwise silently lose every credential.
    if (have && stored(have.body) !== given)
      throw refuse("GATEWAY_SECRET is set, but this gateway already keeps its own secret in storage.", "Remove GATEWAY_SECRET. The gateway keeps using the secret it created.");
    return given;
  }
  if (have) return stored(have.body);
  if (await store.get("control.json")) {
    // Another instance may have created both in between.
    const late = await store.get(SECRET_KEY);
    if (late) return stored(late.body);
    throw refuse("GATEWAY_SECRET is missing, but this storage holds data that was encrypted with it.", "Restore the original GATEWAY_SECRET. The gateway won't create a new one over existing data. To start over instead, empty the storage.");
  }
  const secret = randomBytes(48).toString("base64url");
  if (await store.cas(SECRET_KEY, JSON.stringify({ secret, createdAt: new Date().toISOString() }), null)) return secret;
  const won = await store.get(SECRET_KEY);
  if (!won) throw new Error("secret vanished");
  return stored(won.body);
}

export async function bootOptions(config: Config, store: Store, scrypt?: ScryptCost): Promise<Pick<GatewayOptions, "secret" | "binding">> {
  const secret = await resolveSecret(store, config.secret);
  return config.password ? { secret, binding: await passwordBinding(secret, config.adminPassword, config.password, scrypt) } : { secret };
}

interface RequestContext {
  headers?: Record<string, string | undefined>;
  waitUntil?: (p: Promise<unknown>) => void;
}
/** What Vercel attaches to the running request. */
export function requestContext(): RequestContext {
  try {
    return (globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.() ?? {};
  } catch {
    return {};
  }
}

export interface VercelDeps {
  env: Record<string, string | undefined>;
  store: () => Store;
  transport: Transport;
  connect: ConnectProvider;
  assets?: Assets;
  extra?: Partial<GatewayOptions>;
}

/** The Vercel entry's handler. Storage is opened on the first request, and never outside Production. */
export function vercelHandler(d: VercelDeps): Handler {
  const closed = (problems: ConfigProblem[], preview?: { production: string | null }): Handler => async (req) => closedResponse(req, problems, d.assets, preview);
  if (isPreview(d.env)) {
    const host = d.env.VERCEL_PROJECT_PRODUCTION_URL;
    return closed([], { production: host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null });
  }
  let config: Config;
  try {
    config = loadConfig(d.env);
  } catch (e) {
    console.error(`gateway: refusing to serve. ${e instanceof ConfigError ? e.message : "Startup failed."}`);
    let problems: ConfigProblem[] = [];
    try {
      if (e instanceof ConfigError) problems = configProblems(d.env);
    } catch {}
    return closed(problems);
  }
  const given = { project: d.env.GATEWAY_VERCEL_PROJECT?.trim() || null, team: d.env.GATEWAY_VERCEL_TEAM?.trim() || null };
  const target = { ...config.vercel! };
  let derived = !!(target.project && target.team);
  let starting: Promise<Handler> | null = null;
  let retryAt = 0;
  const start = async (): Promise<Handler> => {
    try {
      const store = d.store();
      const keys = await bootOptions(config, store, d.extra?.scrypt);
      return createApp({ ...config, ...keys, vercel: target, store, transport: d.transport, connect: d.connect, ...d.extra }, d.assets).handle;
    } catch (e) {
      if (e instanceof ConfigError) {
        console.error(`gateway: refusing to serve. ${e.message}`);
        retryAt = Date.now() + 30_000;
        return closed(e.problem ? [e.problem] : []);
      }
      console.error(`gateway: could not open storage (${e instanceof Error ? e.constructor.name : "unknown"})`);
      retryAt = Date.now() + 5_000;
      return closed([]);
    }
  };
  return async (req, ip) => {
    if (!derived) {
      const oidc = requestContext().headers?.["x-vercel-oidc-token"] ?? req.headers.get("x-vercel-oidc-token");
      if (oidc) {
        Object.assign(target, deriveTarget(given, d.env, oidc));
        derived = true;
      }
    }
    if (!starting || (retryAt && Date.now() >= retryAt)) {
      retryAt = 0;
      starting = start();
    }
    return (await starting)(req, ip);
  };
}
