import { existsSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";
import { unlock } from "./account";
import { createApp, type Assets } from "./app";
import { bootOptions } from "./boot";
import { ConfigError, loadServerConfig } from "./config";
import type { ConnectProvider } from "./connect";
import type { GatewayOptions } from "./gateway";
import { safeTransport, type Transport } from "./net";
import { seedControl, type Control } from "./model";
import { nodeHandler, proxyList } from "./node";
import { SqliteStore } from "./sqlite";
import { Doc } from "./store";

const off = async (): Promise<never> => {
  throw new Error("Vercel Connect is unavailable here");
};
const noConnect: ConnectProvider = { token: off, authorize: off, forget() {} };

/** The production server for any machine. */
export async function startServer(env: Record<string, string | undefined>, assets: Assets, o: { transport?: Transport; port?: number; extra?: Partial<GatewayOptions> } = {}) {
  const { port, host, dataDir, proxies, proxyFrom, ...config } = loadServerConfig(env);
  let trusted: (ip: string) => boolean;
  try {
    trusted = proxyList(proxyFrom);
  } catch {
    throw new ConfigError("GATEWAY_TRUSTED_PROXIES must be a comma-separated list of IP addresses or ranges, such as 10.0.0.5,172.18.0.0/16.");
  }
  const file = join(resolve(dataDir), "gateway.sqlite");
  let store: SqliteStore;
  try {
    store = new SqliteStore(file);
  } catch (e) {
    throw new ConfigError(`Can't open ${file} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). Set GATEWAY_DATA_DIR to a writable folder.`);
  }
  let app: ReturnType<typeof createApp>;
  try {
    app = createApp({ ...config, ...(await bootOptions(config, store, o.extra?.scrypt)), store, transport: o.transport ?? safeTransport(), connect: noConnect, noConnect: true, ...o.extra }, assets);
  } catch (e) {
    store.close();
    throw e;
  }
  app.gateway.limiter.recheck = true;
  const handler = nodeHandler(app.handle, { origin: config.origin, trustProxy: false, proxies, proxyFrom: trusted, origins: config.mcpOrigin ? [config.mcpOrigin] : [] });
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }
    void handler(req, res);
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;
  await new Promise<void>((ok, no) => {
    server.once("error", no);
    server.listen(o.port ?? port, host, ok);
  });
  const address = server.address() as { port: number };
  return {
    ...app, config, file, port: address.port,
    async stop() {
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeIdleConnections();
      const t = setTimeout(() => server.closeAllConnections(), 10_000);
      await closed;
      clearTimeout(t);
      await app.gateway.flush();
      store.close();
    },
  };
}

/** `unlock`: clears the lockout from wrong passwords. Works while the server runs. */
export async function unlockServer(env: Record<string, string | undefined>) {
  const file = join(resolve(env.GATEWAY_DATA_DIR || "data"), "gateway.sqlite");
  if (!existsSync(file)) throw new ConfigError(`No gateway data at ${file}. Run this where the server runs, or set GATEWAY_DATA_DIR.`);
  const store = new SqliteStore(file);
  try {
    return await unlock(new Doc<Control>(store, "control.json", seedControl, 1_000_000));
  } finally {
    store.close();
  }
}
