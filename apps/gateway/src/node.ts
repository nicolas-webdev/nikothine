import type { IncomingMessage, ServerResponse } from "node:http";
import { BlockList, isIP } from "node:net";
import type { Handler } from "./app";

const MAX_BODY = 1_100_000;

/** Adapts Node's (req, res) to the fetch handler. */
/** The client address as seen by the outermost of `hops` trusted proxies. Entries further left can be forged. */
export function forwardedFor(header: string | null, hops: number): string | null {
  const list = (header ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!hops || !list.length) return null;
  const ip = list[Math.max(0, list.length - hops)]!;
  return isIP(ip) ? ip : null;
}

const plain = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, "");

export const LOOPBACK = "127.0.0.0/8,::1";

/** Parses a comma-separated list of addresses and CIDR ranges, or `*`. */
export function proxyList(raw: string): (ip: string) => boolean {
  if (raw.trim() === "*") return () => true;
  const list = new BlockList();
  for (const item of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [addr = "", bits, extra] = item.split("/");
    const fam = isIP(addr);
    const type = fam === 6 ? "ipv6" : "ipv4";
    if (!fam || extra !== undefined || (bits !== undefined && (!/^\d{1,3}$/.test(bits) || Number(bits) > (fam === 6 ? 128 : 32)))) throw new Error(item);
    if (bits === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(bits), type);
  }
  return (ip) => {
    const a = plain(ip);
    const fam = isIP(a);
    return !!fam && list.check(a, fam === 6 ? "ipv6" : "ipv4");
  };
}

/**
 * `trustProxy` is for Vercel, which sets these headers itself. Self-hosted servers pass
 * `proxies`, the number of trusted hops, and `origins`, further configured origins.
 */
export function nodeHandler(handle: Handler, opts: { origin: string; trustProxy: boolean; proxies?: number; proxyFrom?: (ip: string) => boolean; origins?: string[] }) {
  const from = opts.proxyFrom ?? proxyList(LOOPBACK);
  const known = new Map((opts.origins ?? []).map((o) => [new URL(o).host, o]));
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const chunks: Buffer[] = [];
      let n = 0;
      for await (const chunk of req) {
        n += (chunk as Buffer).length;
        if (n > MAX_BODY) {
          res.writeHead(413, { "content-type": "application/json", connection: "close" });
          res.end(JSON.stringify({ error: "too_large", message: "The request body is too large." }));
          return;
        }
        chunks.push(chunk as Buffer);
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const target = req.url?.startsWith("/") ? req.url : "/";
      const method = req.method ?? "GET";
      // Vercel only routes hostnames attached to this deployment, so links can use the one called.
      const host = headers.get("host") ?? "";
      const peer = req.socket?.remoteAddress || "unknown";
      // Forwarded headers count only when the connection itself comes from a proxy.
      const hops = opts.proxies && from(peer) ? opts.proxies : 0;
      const seen = ((hops && headers.get("x-forwarded-host")?.split(",")[0]?.trim()) || host).toLowerCase();
      const origin = opts.trustProxy && /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `https://${host.toLowerCase()}` : (known.get(seen) ?? opts.origin);
      const request = new Request(origin + target, { method, headers, body: method === "GET" || method === "HEAD" || !n ? undefined : Buffer.concat(chunks) });
      const forwarded = opts.trustProxy ? (headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim()) : forwardedFor(headers.get("x-forwarded-for"), hops);
      const out = await handle(request, forwarded || peer);
      const body = Buffer.from(await out.arrayBuffer());
      const sent: Record<string, string | string[]> = Object.fromEntries(out.headers);
      const cookies = out.headers.getSetCookie();
      if (cookies.length > 1) sent["set-cookie"] = cookies;
      res.writeHead(out.status, sent);
      res.end(method === "HEAD" ? undefined : body);
    } catch {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "internal", message: "Something went wrong in the gateway." }));
    }
  };
}
