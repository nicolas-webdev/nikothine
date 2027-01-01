import { site, csp, downloads } from "./config.mjs";
import { esc, rebase } from "./html.mjs";
import { logo, icon, starLink } from "./ui.mjs";

const NAV = [
  ["/#features", "features"],
  ["/docs", "docs"],
  ["/changelog", "changelog"],
  ["/download", "download"],
];

export function softwareJsonLd(t) {
  const at = `${site.url}${t.prefix}`;
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: site.name,
    description: t.subhead,
    url: `${at}/`,
    inLanguage: t.lang,
    image: `${site.url}/og.png`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: t.chrome.operatingSystem,
    softwareVersion: site.version,
    downloadUrl: downloads.flatMap((d) => d.files.filter((f) => f.primary).map((f) => site.download(f.asset))),
    installUrl: `${at}/download`,
    releaseNotes: `${at}/changelog`,
    softwareHelp: `${at}/docs`,
    license: t.license.url,
    isAccessibleForFree: true,
    sameAs: [site.repo],
  };
  const { offer } = t.license;
  if (offer) {
    data.offers = { "@type": "Offer", price: offer.price, priceCurrency: offer.currency, description: t.code === "en" ? offer.description : t.license.short };
  }
  return data;
}

const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

/**
 * `path` is the route without its language prefix; every indexed page exists
 * in every language. Pages left out of the index switch to the other home page.
 */
export function layout(ctx, { path, title, description, body, cls = "", jsonLd = [], noindex = false, type = "website", search = false }) {
  const { t, href: to } = ctx;
  const w = t.chrome;
  const full = title ? `${title} · ${site.name}` : `${site.name}: ${t.tagline}`;
  const address = (lang) => `${site.url}${lang.prefix}${path}`;
  const canonical = address(t);
  const others = ctx.locales.filter((l) => l !== t);
  const alternates = noindex
    ? []
    : [...ctx.locales.map((l) => [l.lang, address(l)]), ["x-default", address(ctx.locales[0])]].map(([lang, url]) => `<link rel="alternate" hreflang="${lang}" href="${url}">`);
  const current = (route) => (route !== "/#features" && (path === route || path.startsWith(`${route}/`)) ? ' aria-current="page"' : "");
  const links = NAV.map(([route, key]) => `<a href="${to(route)}"${current(route)}>${w.nav[key]}</a>`).join("");
  const brand = logo(ctx.assets);
  const switches = (cls) =>
    others
      .map((o) => `<a${cls ? ` class="${cls}"` : ""} href="${o.prefix}${noindex ? "/" : path}" hreflang="${o.lang}" lang="${o.lang}" data-lang-switch>${o.languageName}</a>`)
      .join("");

  return rebase(`<!doctype html>
<html lang="${t.lang}" data-base="${site.base}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${canonical}">\n${alternates.join("\n")}`}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${site.colors.light}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${site.colors.dark}" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${site.name}">
<meta property="og:title" content="${esc(full)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${site.url}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(w.ogImageAlt)}">
<meta property="og:locale" content="${t.ogLocale}">
${others.map((o) => `<meta property="og:locale:alternate" content="${o.ogLocale}">`).join("\n")}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(full)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${site.url}/og.png">
<meta name="twitter:image:alt" content="${esc(w.ogImageAlt)}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="${t.prefix}/site.webmanifest">
<link rel="sitemap" type="application/xml" href="/sitemap.xml">
<script src="${ctx.bundle.theme}"></script>
<link rel="stylesheet" href="${ctx.bundle.css}">
<script type="module" src="${ctx.bundle.js}"></script>
${jsonLd.map(ld).join("\n")}
</head>
<body class="${cls}">
<a class="skip" href="#main">${w.skip}</a>
<header class="top">
  <div class="top-in">
    <a class="home" href="${to("/")}" aria-label="${w.home}">${brand}</a>
    <nav class="nav" aria-label="${w.mainNav}">${links}</nav>
    <div class="top-end">
      ${search ? `<button type="button" class="search-open" data-search-open aria-label="${w.searchDocs}" hidden>${icon("search")}<span>${w.searchDocs}</span><kbd>⌘K</kbd></button>` : ""}
      ${starLink(t, "btn-s hide-s")}
      ${switches("lang")}
      <button type="button" class="icon-btn" data-theme-toggle aria-label="${w.theme}" hidden>${icon("theme")}</button>
      <a class="btn btn-quiet btn-s hide-s" href="${to("/download")}">${w.get}</a>
      <details class="menu">
        <summary class="icon-btn" aria-label="${w.menu}">${icon("menu")}</summary>
        <nav aria-label="${w.menu}">${links}<a href="${site.repo}">${w.starMenu}</a>${switches("")}</nav>
      </details>
    </div>
  </div>
</header>
${body}
<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand">
      <a class="home" href="${to("/")}" aria-label="${w.home}">${brand}</a>
      <p>${esc(t.tagline)}${t.period}</p>
      <p class="foot-small">${esc(t.license.kind)}${t.period}<br><a href="${t.license.url}">${esc(t.license.name)}</a></p>
    </div>
    <nav class="foot-cols" aria-label="${w.footer}">
      <div><h2>${w.product}</h2><a href="${to("/#features")}">${w.nav.features}</a><a href="${to("/download")}">${w.nav.download}</a><a href="${to("/changelog")}">${w.nav.changelog}</a><a href="${to("/#faq")}">${w.faq}</a></div>
      <div><h2>${w.docsTitle}</h2><a href="${to("/docs/getting-started")}">${w.gettingStarted}</a><a href="${to("/docs/cli")}">${w.cli}</a><a href="${to("/docs/privacy")}">${w.privacy}</a><a href="${to("/docs/troubleshooting")}">${w.troubleshooting}</a></div>
      <div><h2>${w.project}</h2><a href="${site.repo}">${w.source}</a><a href="${site.contributing}">${w.contributing}</a><a href="${site.releases}">${w.releases}</a><a href="${site.issues}">${w.issue}</a><a href="${site.security}">${w.vulnerability}</a></div>
    </nav>
  </div>
  <div class="wrap foot-base"><span>${esc(t.license.short)}</span><a href="${to("/changelog")}">${w.version(esc(site.version))}</a>${switches("")}<span>${w.noTrackers}</span></div>
</footer>
${search ? `<dialog class="search" data-index="${t.prefix}/search.json" aria-label="${w.searchDocs}"><div class="search-bar">${icon("search")}<input type="search" placeholder="${w.searchDocs}" aria-label="${w.searchDocs}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list"><kbd>esc</kbd></div><ul id="search-results" role="listbox" aria-label="${w.searchResults}"></ul><p class="search-status" role="status"></p></dialog>` : ""}
<div class="sr" role="status" aria-live="polite" data-announce></div>
</body>
</html>
`, site.base);
}
