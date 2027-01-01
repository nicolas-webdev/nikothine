// Shared by the server and the dashboard, so it imports nothing.

/** Where upstream providers send the owner back after signing in. */
export const CALLBACK_PATH = "/oauth/callback";

/** Reads the response of an upstream sign-in and removes it from the address bar and history. */
export function takeCallback(loc: Pick<Location, "pathname" | "search">, hist: Pick<History, "replaceState">): string | null {
  if (loc.pathname !== CALLBACK_PATH) return null;
  const query = loc.search.slice(1);
  hist.replaceState(null, "", "/connectors");
  return query;
}

export const DASHBOARD_PAGES = ["connectors", "profiles", "machines", "pair", "approvals", "activity", "account"] as const;

/** A dashboard path that a sign-in may continue to, in canonical form, or null. */
export function safeNext(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 64) return null;
  if (v === "/") return "/";
  const page = /^\/([a-z]+)\/?$/.exec(v)?.[1];
  if (page) return (DASHBOARD_PAGES as readonly string[]).includes(page) ? `/${page}` : null;
  const code = /^\/pair\/?\?code=([A-Za-z]{4}-[A-Za-z]{4})$/.exec(v)?.[1];
  return code ? `/pair?code=${code.toUpperCase()}` : null;
}

/** Reads the ticket from the fragment of a sign-in link and removes it from the address bar and history. */
export function takeTicket(loc: Pick<Location, "pathname" | "hash">, hist: Pick<History, "replaceState">): string | null {
  if (!/^\/signin\/?$/.test(loc.pathname) || !loc.hash) return null;
  const ticket = loc.hash.slice(1);
  hist.replaceState(null, "", "/signin");
  return ticket;
}
