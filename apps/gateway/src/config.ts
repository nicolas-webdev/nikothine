export interface Config {
  origin: string;
  /** Set only together with an explicit GATEWAY_ORIGIN. */
  mcpOrigin?: string;
  vercel?: VercelTarget;
  /** Other origins Vercel serves this deployment on. */
  aliases?: string[];
  /** Absent when the gateway keeps its own secret in storage. */
  secret?: string;
  /** The owner key (GATEWAY_ADMIN_PASSWORD). */
  adminPassword?: string;
  /** A password a person chose (GATEWAY_PASSWORD). */
  password?: string;
}

export interface VercelTarget {
  project: string | null;
  team: string | null;
}

export class ConfigError extends Error {
  constructor(message: string, readonly problem?: ConfigProblem) {
    super(message);
  }
}

type Env = Record<string, string | undefined>;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;
const COMMON = /^(?:(?:password|passwort|qwerty|letmein|welcome|iloveyou|admin|nikothine|gateway|changeme|123456)[\d\W_]*)+$/i;

/** Whether a password a person chose is among the first anyone would try. */
export function guessable(v: string) {
  return new Set(v.toLowerCase()).size < 5 || COMMON.test(v.trim()) || "01234567890123456789".includes(v) || "abcdefghijklmnopqrstuvwxyz".includes(v.toLowerCase());
}

function httpsOrigin(name: string, raw: string, loopback = false) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ConfigError(`${name} is not set to a valid URL.`);
  }
  if (loopback && u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return u.origin;
  if (u.protocol !== "https:") throw new ConfigError(`${name} must start with https://.`);
  return u.origin;
}

const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

/** These end up in shell commands the owner copies, so only plain names pass. */
export function vercelTarget(env: Env): VercelTarget {
  const read = (name: string) => {
    const v = env[name]?.trim();
    if (!v) return null;
    if (!PLAIN.test(v)) throw new ConfigError(`${name} is not a valid Vercel name.`);
    return v;
  };
  return { project: read("GATEWAY_VERCEL_PROJECT"), team: read("GATEWAY_VERCEL_TEAM") };
}

/**
 * Fills in what wasn't configured from Vercel's own OIDC claims and system variables.
 * The claims only prefill commands shown to the owner, so they aren't verified here.
 */
export function deriveTarget(given: VercelTarget, env: Env, oidc?: string | null): VercelTarget {
  let claims: Record<string, unknown> = {};
  try {
    const part = (oidc || env.VERCEL_OIDC_TOKEN)?.split(".")[1];
    if (part) claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) ?? {};
  } catch {}
  const pick = (...vs: unknown[]) => vs.find((v): v is string => typeof v === "string" && PLAIN.test(v)) ?? null;
  return {
    project: given.project ?? pick(claims.project, claims.project_id, env.VERCEL_PROJECT_ID),
    team: given.team ?? pick(claims.owner, claims.owner_id, env.VERCEL_TEAM_ID),
  };
}

export function devPort(env: Env) {
  const raw = env.GATEWAY_DEV_PORT || env.PORT;
  if (!raw) return 4410;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) throw new ConfigError("GATEWAY_DEV_PORT must be a port number from 1 to 65535.");
  return port;
}

function strong(name: string, v: string | undefined, min: number) {
  if (!v) throw new ConfigError(`${name} is not set.`);
  if (v.length < min || new Set(v).size < 10) throw new ConfigError(`${name} is too weak. Use at least ${min} random characters.`);
  return v;
}

export function checkSecrets(secret: string | undefined, password: string | undefined) {
  const adminPassword = strong("GATEWAY_ADMIN_PASSWORD", password, 24);
  const s = strong("GATEWAY_SECRET", secret, 32);
  if (s === adminPassword) throw new ConfigError("GATEWAY_SECRET and GATEWAY_ADMIN_PASSWORD must differ.");
  return { secret: s, adminPassword };
}

function chosen(v: string) {
  const len = [...v].length;
  if (len < PASSWORD_MIN) throw new ConfigError(`The password in GATEWAY_PASSWORD is too short. It needs at least ${PASSWORD_MIN} characters.`);
  if (len > PASSWORD_MAX) throw new ConfigError(`The password in GATEWAY_PASSWORD is too long. Use at most ${PASSWORD_MAX} characters.`);
  if (guessable(v)) throw new ConfigError("The password in GATEWAY_PASSWORD is too easy to guess.");
  return v;
}

type Attempt = <T>(name: string, fix: string, fn: () => T) => T | undefined;

function credentials(env: Env, attempt: Attempt, where: string): Pick<Config, "secret" | "adminPassword" | "password"> {
  const out: Pick<Config, "secret" | "adminPassword" | "password"> = {};
  const gen = `Generate a value with \`openssl rand -base64 32\` and ${where}.`;
  const pick = `Choose a password of at least ${PASSWORD_MIN} characters, such as four unrelated words, and ${where} as GATEWAY_PASSWORD.`;
  if (!env.GATEWAY_PASSWORD && !env.GATEWAY_ADMIN_PASSWORD)
    attempt("GATEWAY_PASSWORD", pick, () => { throw new ConfigError("No password is set. GATEWAY_PASSWORD (or GATEWAY_ADMIN_PASSWORD) is needed to sign in."); });
  if (env.GATEWAY_PASSWORD) out.password = attempt("GATEWAY_PASSWORD", pick, () => chosen(env.GATEWAY_PASSWORD!));
  if (env.GATEWAY_ADMIN_PASSWORD)
    out.adminPassword = attempt("GATEWAY_ADMIN_PASSWORD", `This is an optional owner key. ${gen} Keep a copy in your password manager. Or remove it and use GATEWAY_PASSWORD instead.`, () => strong("GATEWAY_ADMIN_PASSWORD", env.GATEWAY_ADMIN_PASSWORD, 24));
  if (env.GATEWAY_SECRET)
    out.secret = attempt("GATEWAY_SECRET", `This encrypts stored credentials. ${gen} A new gateway doesn't need it: remove the variable and the gateway creates its own.`, () => strong("GATEWAY_SECRET", env.GATEWAY_SECRET, 32));
  if (out.password && out.password === out.adminPassword)
    attempt("GATEWAY_PASSWORD", "Choose a different password, or remove GATEWAY_ADMIN_PASSWORD.", () => { throw new ConfigError("GATEWAY_PASSWORD and GATEWAY_ADMIN_PASSWORD must differ."); });
  if (out.secret && (out.secret === out.adminPassword || out.secret === out.password))
    attempt("GATEWAY_SECRET", "Generate a separate random value for each.", () => { throw new ConfigError(`GATEWAY_SECRET and ${out.secret === out.adminPassword ? "GATEWAY_ADMIN_PASSWORD" : "GATEWAY_PASSWORD"} must differ.`); });
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

function mcpOrigin(env: Env, origin: string | undefined, attempt: Attempt, loopback = false) {
  if (!env.GATEWAY_MCP_ORIGIN) return undefined;
  const mcp = attempt("GATEWAY_MCP_ORIGIN", "Set GATEWAY_ORIGIN to the dashboard address and this to a second https:// address, or remove it.", () => {
    if (!env.GATEWAY_ORIGIN) throw new ConfigError("GATEWAY_MCP_ORIGIN needs GATEWAY_ORIGIN to be set too.");
    return httpsOrigin("GATEWAY_MCP_ORIGIN", env.GATEWAY_MCP_ORIGIN!, loopback);
  });
  return mcp !== origin ? mcp : undefined;
}

const strict: Attempt = (_n, _f, fn) => fn();

/** The Deploy Button may attach storage and variables to every environment. Only Production may use them. */
export function isPreview(env: Env) {
  const e = env.VERCEL_ENV || env.VERCEL_TARGET_ENV;
  return !!e && e !== "production";
}

function readVercel(env: Env, attempt: Attempt): Config {
  if (isPreview(env)) throw new ConfigError("The gateway serves only in Production.");
  const creds = credentials(env, attempt, "add it for Production");
  if (!env.BLOB_READ_WRITE_TOKEN && !env.BLOB_STORE_ID)
    attempt("Vercel Blob store", "In the Vercel project, open Storage, create a private Blob store and connect it to Production.", () => {
      throw new ConfigError("No Vercel Blob store is connected (BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN).");
    });
  const host = (env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL) || env.VERCEL_URL;
  const raw = env.GATEWAY_ORIGIN || (host ? `https://${host}` : "");
  const origin = attempt("GATEWAY_ORIGIN", raw ? "Use an address like https://gateway.example.com, or remove it to use the project's production domain." : "Deploy on Vercel with system environment variables exposed, or set this to your https:// address.", () => httpsOrigin("GATEWAY_ORIGIN", raw))!;
  const vercel: VercelTarget = { project: null, team: null };
  for (const [k, n] of [["project", "GATEWAY_VERCEL_PROJECT"], ["team", "GATEWAY_VERCEL_TEAM"]] as const)
    vercel[k] = attempt(n, "Use the plain name from Vercel, or remove this optional variable.", () => vercelTarget({ [n]: env[n] })[k]) ?? null;
  const config: Config = { ...creds, origin, vercel: deriveTarget(vercel, env) };
  const aliases = [env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_URL, env.VERCEL_BRANCH_URL]
    .filter((h): h is string => !!h && /^[a-z0-9.-]+(:\d+)?$/i.test(h) && URL.canParse(`https://${h}`))
    .map((h) => new URL(`https://${h}`).origin);
  if (aliases.length) config.aliases = [...new Set(aliases)];
  const mcp = mcpOrigin(env, origin, attempt);
  if (mcp) config.mcpOrigin = mcp;
  return config;
}

export function loadConfig(env: Env): Config {
  return readVercel(env, strict);
}

export interface SelfHosted extends Config {
  port: number;
  host: string;
  dataDir: string;
  /** Number of reverse proxies in front whose X-Forwarded-For entries are trusted. */
  proxies: number;
  /** Addresses those proxies connect from. */
  proxyFrom: string;
}

/** Configuration for the standalone Node server. */
export function loadServerConfig(env: Env): SelfHosted {
  const creds = credentials(env, strict, "set it");
  if (!env.GATEWAY_ORIGIN) throw new ConfigError("GATEWAY_ORIGIN is not set. Set it to the public address of this gateway, such as https://gateway.example.com.");
  const origin = httpsOrigin("GATEWAY_ORIGIN", env.GATEWAY_ORIGIN, true);
  const config: SelfHosted = { ...creds, origin, port: 8080, host: env.HOST || "127.0.0.1", dataDir: env.GATEWAY_DATA_DIR || "data", proxies: 0, proxyFrom: env.GATEWAY_TRUSTED_PROXIES?.trim() || "127.0.0.0/8,::1" };
  const mcp = mcpOrigin(env, origin, strict, true);
  if (mcp) config.mcpOrigin = mcp;
  if (env.PORT) {
    const port = Number(env.PORT);
    if (!/^\d+$/.test(env.PORT) || port < 1 || port > 65535) throw new ConfigError("PORT must be a port number from 1 to 65535.");
    config.port = port;
  }
  const t = (env.GATEWAY_TRUST_PROXY ?? "").trim().toLowerCase();
  if (["true", "yes", "on"].includes(t)) config.proxies = 1;
  else if (/^\d$/.test(t)) config.proxies = Number(t);
  else if (!["", "false", "no", "off"].includes(t)) throw new ConfigError("GATEWAY_TRUST_PROXY must be 1 (or the number of proxies in front of the gateway), or 0.");
  return config;
}

export interface ConfigProblem {
  name: string;
  problem: string;
  fix: string;
}

/** Everything wrong with the configuration, for the setup page. Names variables, never values. */
export function configProblems(env: Env): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  if (isPreview(env)) return out;
  readVercel(env, (name, fix, fn) => {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      out.push({ name, problem: e.message, fix });
      return undefined;
    }
  });
  return out;
}

/** Demo data is for the local dev server only. */
export function devDemo(env: Env) {
  if (env.GATEWAY_DEV_DEMO !== "1" && env.GATEWAY_DEV_DEMO !== "new") return false;
  if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL || env.NOW_REGION || env.NODE_ENV === "production")
    throw new ConfigError("GATEWAY_DEV_DEMO works only with the local dev server.");
  return true;
}
