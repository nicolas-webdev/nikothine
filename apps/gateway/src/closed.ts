import type { ConfigProblem } from "./config";
import { acceptedLanguages, messages, resolveLocale, type Locale } from "./i18n";
import { notice } from "./i18n/notice";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const prose = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

export const DOCS_URL = "https://nicolas-webdev.github.io/nikothine/docs/gateway";

/** Server-rendered pages follow the browser; there is no choice to remember here. */
export const requestLocale = (req: Request): Locale => resolveLocale(null, acceptedLanguages(req.headers.get("accept-language")));

/** Whether a browser is asking for a page, rather than a program for the API. */
export function wantsPage(req: Request) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const { pathname } = new URL(req.url);
  if (/^\/(?:api|mcp|\.well-known|assets)(?:\/|$)/.test(pathname) || (/^\/oauth\//.test(pathname) && pathname !== "/oauth/authorize")) return false;
  return (req.headers.get("accept") ?? "").includes("text/html");
}

export function closedPage(problems: ConfigProblem[], locale: Locale = "en") {
  const to = messages(locale);
  const t = to.setup;
  /** One part of a problem. A sentence without a translation stays as thrown, marked as English. */
  const part = (tag: "strong" | "p", text: string, cls = "") => {
    const shown = notice(text, to);
    const lang = locale !== "en" && shown === text && / /.test(text) ? ` lang="en"` : "";
    return `<${tag}${cls}${lang}>${tag === "p" ? prose(shown) : esc(shown)}</${tag}>`;
  };
  const list = problems.length
    ? `<p class="muted">${t.closed(problems.length)}</p>
<ul class="card problems">${problems.map((p) => `<li class="row"><div class="grow wrap">${part("strong", p.name)}${part("p", p.problem)}${part("p", p.fix, ' class="muted small"')}</div></li>`).join("")}</ul>
<h2>${t.howTo}</h2>
<ol class="steps">
${t.steps.map((step) => `<li>${step}</li>`).join("\n")}
</ol>`
    : `<p class="muted">${t.couldNotStart}</p>`;
  return frame(locale, t.title, problems.length ? t.heading : t.unavailable, `${list}
<p class="small muted"><a href="${DOCS_URL}">${t.guide}</a></p>`);
}

export function previewPage(production: string | null, locale: Locale = "en") {
  const t = messages(locale).setup;
  return frame(locale, t.previewTitle, t.previewHeading, `<p class="muted">${t.previewText}</p>
${production ? `<p><a class="button primary" href="${esc(production)}/">${t.openGateway}</a></p>` : `<p class="muted">${t.openProduction}</p>`}`);
}

function frame(locale: Locale, title: string, heading: string, body: string) {
  const name = messages(locale).title;
  return `<!doctype html><html lang="${locale}" class="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${title} · ${name}</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="stylesheet" href="/assets/app.css"></head><body><div class="login"><div class="panel stack setup"><div class="brand"><img src="/favicon.svg" alt="" width="24" height="24">${name}</div><h1>${heading}</h1>
${body}</div></div></body></html>`;
}
