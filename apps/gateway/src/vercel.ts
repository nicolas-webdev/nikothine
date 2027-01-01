import type { IncomingMessage, ServerResponse } from "node:http";
import assets from "virtual:assets";
import { BlobStore } from "./blob";
import { requestContext, vercelHandler } from "./boot";
import { vercelConnect } from "./connect";
import { safeTransport } from "./net";
import { nodeHandler } from "./node";
import { SAVINGS } from "./store";

const handle = vercelHandler({
  env: process.env,
  store: () => new BlobStore(),
  transport: safeTransport(),
  connect: vercelConnect,
  assets,
  extra: { savings: SAVINGS, background: (p) => requestContext().waitUntil?.(p) },
});
// Vercel routes only hostnames attached to this deployment, and the handler takes the origin from each request.
const handler = nodeHandler(handle, { origin: "https://localhost", trustProxy: true });

export default function vercel(req: IncomingMessage, res: ServerResponse) {
  return handler(req, res);
}
