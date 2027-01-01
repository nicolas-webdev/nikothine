import type { ConfigProblem } from "./config";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const prose = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

export const DOCS_URL = "https://nicolas-webdev.github.io/nikothine/docs/gateway";

/** Whether a browser is asking for a page, rather than a program for the API. */
export function wantsPage(req: Request) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const { pathname } = new URL(req.url);
  if (/^\/(?:api|mcp|\.well-known|assets)(?:\/|$)/.test(pathname) || (/^\/oauth\//.test(pathname) && pathname !== "/oauth/authorize")) return false;
  return (req.headers.get("accept") ?? "").includes("text/html");
}

export function closedPage(problems: ConfigProblem[]) {
  const list = problems.length
    ? `<p class="muted">Your gateway is deployed, but it stays closed until ${problems.length === 1 ? "this is" : "these are"} fixed.</p>
<ul class="card problems">${problems.map((p) => `<li class="row"><div class="grow wrap"><strong>${esc(p.name)}</strong><p>${prose(p.problem)}</p><p class="muted small">${prose(p.fix)}</p></div></li>`).join("")}</ul>
<h2>How to fix it</h2>
<ol class="steps">
<li>Open this project on <a href="https://vercel.com/dashboard" rel="noreferrer">Vercel</a>, then <strong>Settings → Environment Variables</strong>.</li>
<li>Make the changes above.</li>
<li>Open <strong>Deployments</strong>, choose <strong>Redeploy</strong> on the latest production deployment, and reload this page. Changes apply only to new deployments.</li>
</ol>`
    : `<p class="muted">The gateway couldn't start. Check the function logs of this project on Vercel, then redeploy.</p>`;
  return frame("Finish setting up", problems.length ? "Finish setting up your gateway" : "The gateway isn't available", `${list}
<p class="small muted"><a href="${DOCS_URL}">Read the gateway guide</a></p>`);
}

export function previewPage(production: string | null) {
  return frame("Preview deployment", "This is a preview deployment", `<p class="muted">The gateway runs only in Production, so previews never touch your live data.</p>
${production ? `<p><a class="button primary" href="${esc(production)}/">Open your gateway</a></p>` : `<p class="muted">Open the production address of this project instead.</p>`}`);
}

function frame(title: string, heading: string, body: string) {
  return `<!doctype html><html lang="en" class="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${title} · nikothine gateway</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="stylesheet" href="/assets/app.css"></head><body><div class="login"><div class="panel stack setup"><div class="brand"><img src="/favicon.svg" alt="" width="24" height="24">nikothine gateway</div><h1>${heading}</h1>
${body}</div></div></body></html>`;
}
