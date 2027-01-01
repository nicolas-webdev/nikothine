import { randomBytes } from "node:crypto";
import http from "node:http";
import assets from "virtual:assets";
import { admin } from "./admin";
import { createApp } from "./app";
import { ConfigError, checkSecrets, devDemo, devPort, loadServerConfig, vercelTarget } from "./config";
import { vercelConnect, type ConnectProvider } from "./connect";
import { demoUpstream, seedDemo } from "./demo";
import { MOCK_URL, mockUpstream } from "./mock";
import { safeTransport } from "./net";
import { nodeHandler } from "./node";
import { MemoryStore } from "./store";

const generated = !process.env.GATEWAY_ADMIN_PASSWORD && !process.env.GATEWAY_PASSWORD;
let secrets: { secret: string; adminPassword?: string; password?: string }, port: number, vercel, demo: boolean;
try {
  port = devPort(process.env);
  vercel = vercelTarget(process.env);
  demo = devDemo(process.env);
  const secret = process.env.GATEWAY_SECRET || randomBytes(32).toString("base64url");
  if (process.env.GATEWAY_PASSWORD) {
    const { password, adminPassword } = loadServerConfig({ ...process.env, GATEWAY_SECRET: secret, GATEWAY_ORIGIN: "http://localhost", GATEWAY_MCP_ORIGIN: "", PORT: "", GATEWAY_TRUST_PROXY: "" });
    secrets = { secret, password, adminPassword };
  } else secrets = checkSecrets(secret, process.env.GATEWAY_ADMIN_PASSWORD || randomBytes(18).toString("base64url"));
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  console.error(e.message);
  process.exit(1);
}

const origin = `http://127.0.0.1:${port}`;
// Browsers allow passkeys on localhost but not on an IP address.
const named = `http://localhost:${port}`;
const autoPair = process.env.GATEWAY_DEV_AUTOPAIR === "1";
const base = { ...secrets, origin, aliases: [named], vercel, store: new MemoryStore(), dev: { autoPair } };

async function sample() {
  const mock = mockUpstream({ sse: true, sessions: true });
  const real = safeTransport();
  const off = async (): Promise<never> => {
    throw new Error("Vercel Connect is off in dev");
  };
  // Only use Vercel Connect locally when a token is passed explicitly.
  const connect: ConnectProvider = process.env.VERCEL_OIDC_TOKEN ? vercelConnect : { token: off, authorize: off, forget() {} };
  const app = createApp({ ...base, connect, noConnect: !process.env.VERCEL_OIDC_TOKEN, transport: (url, init) => (url === MOCK_URL ? mock.transport(url, init) : real(url, init)) }, assets);
  const { gateway } = app;
  await admin(gateway, "POST", ["connectors"], { name: "Sample", url: MOCK_URL, auth: { kind: "none" } });
  const { profiles } = (await admin(gateway, "GET", ["state"], {})) as { profiles: { id: string; rev: string }[] };
  for (const [id, access] of [["development", "write"], ["design", "read"]])
    await admin(gateway, "PATCH", ["profiles", id!], { rev: profiles.find((p) => p.id === id)!.rev, grants: { sample: { access } } });
  return app;
}

async function showcase() {
  const { approve, ...up } = demoUpstream();
  // Sign-in comes straight back, as if the provider had agreed.
  const app = createApp({ ...base, ...up, noConnect: true, dev: { autoPair, authorize: approve } }, assets);
  if (process.env.GATEWAY_DEV_DEMO === "new") return app;
  const refill = await seedDemo(app.gateway);
  // Approvals last 10 minutes; keep one waiting for later screenshots.
  setInterval(() => void refill().catch(() => {}), 60_000).unref();
  return app;
}

const { gateway, handle } = await (demo ? showcase() : sample());
const hosts = new Map([origin, named].map((o) => [new URL(o).host, nodeHandler(handle, { origin: o, trustProxy: false })]));
const link = generated ? (await gateway.account.mintLink({ key: secrets.adminPassword }, "dev", demo ? named : origin)).url : null;

http
  .createServer((req, res) => {
    const inner = hosts.get(req.headers.host ?? "");
    if (!inner) {
      res.writeHead(421).end(`Use ${origin}`);
      return;
    }
    void inner(req, res);
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`nikothine gateway (dev, in-memory) on ${origin}`);
    console.log(`For passkeys use ${named}`);
    if (generated) console.log(`Dashboard password for this run: ${secrets.adminPassword}`);
    if (link) console.log(`Sign-in link, valid once for 60 seconds: ${link}`);
    if (autoPair) console.log("Auto-pairing is on.");
    if (demo) console.log(`${process.env.GATEWAY_DEV_DEMO === "new" ? "Empty demo gateway." : "Demo data is loaded."} No outside service is contacted.`);
  });
