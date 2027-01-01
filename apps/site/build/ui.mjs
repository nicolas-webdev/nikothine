import { site } from "./config.mjs";
import { esc } from "./html.mjs";

const MARK = "M0 238V10A10 10 0 0 1 10 0H128A128 128 0 0 1 256 128V238A10 10 0 0 1 246 248H196A10 10 0 0 1 186 238V128A58 58 0 0 0 70 128V238A10 10 0 0 1 60 248H10A10 10 0 0 1 0 238ZM89 209a39 39 0 1 0 78 0a39 39 0 1 0 -78 0Z";

export const mark = (cls = "mark") =>
  `<svg class="${cls}" viewBox="0 -4 256 256" aria-hidden="true" focusable="false"><path d="${MARK}" fill="currentColor"/></svg>`;

const ICONS = {
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  arrow: '<path d="M5 12h14m0 0-5.5-5.5M19 12l-5.5 5.5"/>',
  out: '<path d="M8 16 16.5 7.5M9.5 7.5h7v7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  menu: '<path d="M4 8h16M4 16h16"/>',
  theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/>',
  play: '<path d="M8 5.5v13l11-6.5Z" fill="currentColor"/>',
  undo: '<path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  shield: '<path d="M12 3.5 5 6v5.5c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9V6Z"/><path d="m9 12 2.2 2.2L15.2 10"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l3 3"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6"/>',
  off: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
  hand: '<path d="M5 4.5 18.5 10l-5.8 2.2L10.5 18Z"/><path d="m13 13 5.5 5.5"/>',
  laptop: '<rect x="4.5" y="5" width="15" height="10.5" rx="1.8"/><path d="M2.5 19h19"/>',
  server: '<rect x="4" y="4.5" width="16" height="6.5" rx="1.8"/><rect x="4" y="13" width="16" height="6.5" rx="1.8"/><path d="M7.5 7.75h.01M7.5 16.25h.01"/>',
  branch: '<circle cx="7" cy="6" r="2.2"/><circle cx="7" cy="18" r="2.2"/><circle cx="17" cy="8" r="2.2"/><path d="M7 8.2v7.6M17 10.2c0 4-10 2.5-10 5.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  star: '<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8Z"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8h.01"/>',
};

export const icon = (name, cls = "i") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;

export const github = `<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"/></svg>`;

export function logo(assets) {
  if (!assets.logo) return `<span class="logo logo-text">${mark()}<span>${site.name}</span></span>`;
  const { width, height } = assets.logo;
  return `<span class="logo"><img class="only-light" src="/logo.svg" width="${width}" height="${height}" alt="${site.name}"><img class="only-dark" src="/logo-dark.svg" width="${width}" height="${height}" alt="${site.name}"></span>`;
}

export function command(cmd, label) {
  return `<div class="cmd"><span class="cmd-prompt" aria-hidden="true">$</span><code>${esc(cmd).replace(/([^/:])\/(?=\w)/g, "$1/<wbr>")}</code><button type="button" class="cmd-copy" data-copy="${esc(cmd)}" aria-label="${esc(label)}" hidden>${icon("copy", "i i-copy")}${icon("check", "i i-done")}</button></div>`;
}

// Browsers do not reliably say which chip a Mac has, so this leads to the choice.
export const macButton = (ctx, cls = "") => `<a class="btn btn-primary ${cls}" href="${ctx.href("/download")}">${icon("download")}${ctx.t.ui.downloadMac}</a>`;

export const starLink = (t, cls = "btn-s") =>
  `<a class="btn btn-quiet star ${cls}" href="${site.repo}" aria-label="${t.chrome.starLabel}">${github}<span>${t.chrome.star}</span>${icon("star", "i i-star")}</a>`;

const vercel = '<svg class="i i-vercel" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 3 23 21H1Z"/></svg>';

/** Drawn here, because the site loads no images from other origins. */
export const deployButton = (label, cls = "") =>
  `<a class="btn btn-deploy ${cls}" href="${esc(site.deployGateway)}" rel="noopener">${vercel}${label}</a>`;

export const more = (href, text) => `<a class="more" href="${href}">${text}${icon("arrow")}</a>`;
