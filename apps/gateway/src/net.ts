import { lookup } from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { VERSION, bad } from "./util";

export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export type Resolver = (host: string) => Promise<string[]>;

export class BlockedError extends Error {}

const v4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) v4.addSubnet(net, bits, "ipv4");

// Only global unicast IPv6 is allowed, minus tunnelling and special ranges.
const v6global = new BlockList();
v6global.addSubnet("2000::", 3, "ipv6");
const v6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  v6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(addr: string): boolean {
  const family = isIP(addr);
  if (family === 4) return !v4.check(addr, "ipv4");
  if (family === 6) return v6global.check(addr, "ipv6") && !v6.check(addr, "ipv6");
  return false;
}

const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

/** Static checks. Resolved addresses are checked again on every connection. */
export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw bad("Enter a valid URL.");
  }
  if (u.protocol !== "https:") throw bad("The URL must start with https://.");
  if (u.username || u.password) throw bad("The URL must not contain a username or password.");
  const host = hostOf(u);
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw bad("Private or local addresses are not allowed.");
  } else if (!host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|localdomain)$/.test(host)) {
    throw bad("Private or local hosts are not allowed.");
  }
  u.hash = "";
  return u;
}

export const systemResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export async function resolvePublic(host: string, resolve: Resolver = systemResolver): Promise<string[]> {
  const addrs = isIP(host) ? [host] : await resolve(host);
  if (!addrs.length) throw new BlockedError("The host did not resolve.");
  if (!addrs.every(isPublicAddress)) throw new BlockedError("The host resolves to a private or local address.");
  return addrs;
}

/**
 * HTTPS transport that connects only to the addresses it just checked
 * (no DNS rebinding) and never follows redirects.
 */
export function safeTransport(resolve: Resolver = systemResolver): Transport {
  return async (raw, init) => {
    let u: URL;
    try {
      u = checkUrl(raw);
    } catch (e) {
      throw new BlockedError((e as Error).message);
    }
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    const host = hostOf(u);
    const addrs = await resolvePublic(host, resolve);
    signal?.throwIfAborted();
    const entries = addrs.map((address) => ({ address, family: isIP(address) }));
    const headers: Record<string, string> = { "accept-encoding": "identity", "user-agent": `nikothine-gateway/${VERSION}` };
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const body = typeof init.body === "string" ? Buffer.from(init.body) : undefined;
    if (body) headers["content-length"] = String(body.length);

    return new Promise<Response>((done, fail) => {
      const req = https.request(
        {
          host,
          port: u.port || 443,
          path: u.pathname + u.search,
          method: init.method ?? "GET",
          headers,
          agent: false,
          signal,
          lookup: (_h, opts, cb) => {
            if ((opts as { all?: boolean }).all) (cb as any)(null, entries);
            else cb(null, entries[0]!.address, entries[0]!.family);
          },
        },
        (res) => {
          const status = res.statusCode ?? 502;
          const out = new Headers();
          try {
            for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(", ") : v);
            const empty = [204, 205, 304].includes(status);
            if (empty) res.resume();
            done(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream), { status, headers: out }));
          } catch (e) {
            res.destroy();
            fail(e);
          }
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  };
}
