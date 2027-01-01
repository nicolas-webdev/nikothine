import { site, license, csp, downloads } from "./config.mjs";
import { esc, rebase } from "./html.mjs";
import { logo, icon, starLink } from "./ui.mjs";

const NAV = [
  ["/#features", "Features"],
  ["/docs", "Docs"],
  ["/changelog", "Changelog"],
  ["/download", "Download"],
];

export function softwareJsonLd() {
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: site.name,
    description: site.subhead,
    url: `${site.url}/`,
    image: `${site.url}/og.png`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "macOS 13 or later (Apple silicon or Intel), Linux (command-line tool)",
    softwareVersion: site.version,
    downloadUrl: downloads.flatMap((d) => d.files.filter((f) => f.primary).map((f) => site.download(f.asset))),
    installUrl: `${site.url}/download`,
    releaseNotes: `${site.url}/changelog`,
    softwareHelp: `${site.url}/docs`,
    license: license.url,
    isAccessibleForFree: true,
    sameAs: [site.repo],
  };
  if (license.offer) {
    data.offers = { "@type": "Offer", price: license.offer.price, priceCurrency: license.offer.currency, description: license.offer.description };
  }
  return data;
}

const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

export function layout(ctx, { path, title, description, body, cls = "", jsonLd = [], noindex = false, type = "website", search = false }) {
  const full = title ? `${title} · ${site.name}` : `${site.name}: ${site.tagline}`;
  const canonical = `${site.url}${path}`;
  const current = (href) => (href !== "/#features" && (path === href || path.startsWith(`${href}/`)) ? ' aria-current="page"' : "");
  const links = NAV.map(([href, label]) => `<a href="${href}"${current(href)}>${label}</a>`).join("");
  const brand = logo(ctx.assets);

  return rebase(`<!doctype html>
<html lang="en" data-base="${site.base}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${canonical}">`}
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
<meta property="og:image:alt" content="${esc(`${site.name}: ${site.headline}`)}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(full)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${site.url}/og.png">
<meta name="twitter:image:alt" content="${esc(`${site.name}: ${site.headline}`)}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="sitemap" type="application/xml" href="/sitemap.xml">
<script src="${ctx.bundle.theme}"></script>
<link rel="stylesheet" href="${ctx.bundle.css}">
<script type="module" src="${ctx.bundle.js}"></script>
${jsonLd.map(ld).join("\n")}
</head>
<body class="${cls}">
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="top-in">
    <a class="home" href="/" aria-label="${site.name} home">${brand}</a>
    <nav class="nav" aria-label="Main">${links}</nav>
    <div class="top-end">
      ${search ? `<button type="button" class="search-open" data-search-open aria-label="Search docs" hidden>${icon("search")}<span>Search docs</span><kbd>⌘K</kbd></button>` : ""}
      ${starLink("btn-s hide-s")}
      <button type="button" class="icon-btn" data-theme-toggle aria-label="Switch between light and dark" hidden>${icon("theme")}</button>
      <a class="btn btn-quiet btn-s hide-s" href="/download">Get ${site.name}</a>
      <details class="menu">
        <summary class="icon-btn" aria-label="Menu">${icon("menu")}</summary>
        <nav aria-label="Menu">${links}<a href="${site.repo}">Star on GitHub</a></nav>
      </details>
    </div>
  </div>
</header>
${body}
<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand">
      <a class="home" href="/" aria-label="${site.name} home">${brand}</a>
      <p>${esc(site.tagline)}.</p>
      <p class="foot-small">${esc(license.kind)}.<br><a href="${license.url}">${esc(license.name)}</a></p>
    </div>
    <nav class="foot-cols" aria-label="Footer">
      <div><h2>Product</h2><a href="/#features">Features</a><a href="/download">Download</a><a href="/changelog">Changelog</a><a href="/#faq">FAQ</a></div>
      <div><h2>Docs</h2><a href="/docs/getting-started">Getting started</a><a href="/docs/cli">Command line</a><a href="/docs/privacy">Privacy</a><a href="/docs/troubleshooting">Troubleshooting</a></div>
      <div><h2>Project</h2><a href="${site.repo}">Source on GitHub</a><a href="${site.contributing}">Contributing</a><a href="${site.releases}">Releases</a><a href="${site.issues}">Report an issue</a><a href="${site.security}">Report a vulnerability</a></div>
    </nav>
  </div>
  <div class="wrap foot-base"><span>${esc(license.short)}</span><a href="/changelog">Version ${esc(site.version)}</a><span>No trackers on this site.</span></div>
</footer>
${search ? `<dialog class="search" data-index="/search.json" aria-label="Search docs"><div class="search-bar">${icon("search")}<input type="search" placeholder="Search docs" aria-label="Search docs" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list"><kbd>esc</kbd></div><ul id="search-results" role="listbox" aria-label="Results"></ul><p class="search-status" role="status"></p></dialog>` : ""}
<div class="sr" role="status" aria-live="polite" data-announce></div>
</body>
</html>
`, site.base);
}
