import { site, agents, trailer } from "./config.mjs";
import { esc } from "./html.mjs";
import { icon, mark, command, macButton, more, github, deployButton } from "./ui.mjs";
import { converge, tour, track } from "./tour.mjs";
import { downloadBlock } from "./download.mjs";

const eyebrow = (n, text) => `<p class="eyebrow"><span>${n}</span>${text}</p>`;

const commands = [
  "nikothine scan",
  "nikothine usage",
  "nikothine fix",
  "nikothine add code-review codex",
  "nikothine sync code-review --apply",
  "nikothine profile on Writing claude codex",
  "nikothine undo",
];

export function landing(ctx) {
  const { t, assets, href } = ctx;
  const w = t.landing;
  const shot = (name, alt, sizes = "(max-width: 1240px) 100vw, 1200px") => `<div class="shot">${assets.shot(name, { alt, sizes })}</div>`;
  const [first, second] = t.headline;

  const ledger = agents.managed
    .map((a) => `<tr><th scope="row">${a.name}</th><td><code>${a.skills}</code></td><td><code>${a.rules}</code></td><td><code>${a.mcp}</code></td></tr>`)
    .join("");

  return `<main id="main">
<section class="hero wrap">
  <div class="hero-head">
    <a class="pill" href="${href("/changelog")}"><span class="dot"></span>${w.version(esc(site.version))}<span class="pill-sep">${w.whatChanged}</span>${icon("arrow")}</a>
    <h1><span>${first}</span> <span>${second}</span></h1>
    ${converge()}
  </div>
  <div class="hero-row">
    <div class="hero-copy"><p class="lede">${esc(t.subhead)}</p><p class="oss"><a href="${site.repo}">${github}${esc(t.license.kind)}</a><span aria-hidden="true">·</span><a href="${t.license.url}">${esc(t.license.name)}</a></p></div>
    <div class="hero-act">
      <div class="actions">${macButton(ctx, "btn-l")}<a class="btn btn-quiet btn-l" href="${href("/docs/getting-started")}">${w.readDocs}</a></div>
      ${command(site.install, t.ui.copyInstall)}
      <p class="fine">${w.fine} <a href="${href("/download")}">${w.otherDownloads}</a></p>
    </div>
  </div>
</section>

<div class="stage-wrap">
  <div class="stage">
    <div class="shot shot-hero">${assets.shot("home", { alt: w.heroAlt, sizes: "(max-width: 1320px) 94vw, 1200px", eager: true })}</div>
  </div>
</div>

<section class="agents wrap" aria-labelledby="agents-h">
  <h2 id="agents-h" class="label">${w.worksWith}</h2>
  <ul class="agent-row">${agents.managed.map((a) => `<li><span class="agent-name">${a.name}</span><code>${a.home}</code></li>`).join("")}</ul>
  <p class="fine">${w.alsoInspects} <a href="${href("/docs/guide#supported-agents")}">${w.perAgent}</a></p>
</section>

<section class="section wrap problem" aria-labelledby="problem-h">
  <div class="split-head">
    <h2 id="problem-h">${w.problemTitle}</h2>
    <p>${w.problemText}</p>
  </div>
  <div class="ledger">
    <table>
      <caption class="sr">${w.ledgerCaption}</caption>
      <thead><tr>${w.ledgerHead.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
      <tbody>${ledger}</tbody>
    </table>
    <div class="ledger-sum">${mark()}<p>${w.onePlace}</p></div>
  </div>
</section>

<div id="features">
${tour(ctx, shot)}

<section class="band" id="sync" aria-labelledby="sync-h">
  <div class="wrap">
    <div class="split-head">
      <div>${eyebrow("05", w.sync.eyebrow)}<h2 id="sync-h">${w.sync.title}</h2></div>
      <p>${w.sync.text}</p>
    </div>
    <div class="ways">
      <article class="way">
        <div class="flow" aria-hidden="true"><span>${icon("laptop")}</span><i></i><span class="flow-mid">${icon("lock")}</span><i></i><span>${icon("laptop")}</span></div>
        <h3>${w.sync.githubTitle}</h3>
        <p>${w.sync.githubText}</p>
        ${more(href("/docs/sync#sync-macs-through-github"), w.sync.githubLink)}
      </article>
      <article class="way">
        <div class="flow" aria-hidden="true"><span>${icon("laptop")}</span><i class="flow-ssh" data-label="ssh"></i><span>${icon("server")}</span></div>
        <h3>${w.sync.sshTitle}</h3>
        <p>${w.sync.sshText}</p>
        ${more(href("/docs/machines"), w.sync.sshLink)}
      </article>
        ${shot("sync", w.sync.alt, "(max-width: 960px) 100vw, 760px")}
    </div>
  </div>
</section>

<section class="section wrap" id="gateway" aria-labelledby="gateway-h">
  <div class="split-head">
    <div>${eyebrow("06", w.gateway.eyebrow)}<h2 id="gateway-h">${w.gateway.title}</h2></div>
    <p>${w.gateway.text}</p>
  </div>
  <div class="options">
    <article class="way">
      <p class="label">${w.gateway.readyLabel}</p>
      <h3>Zapier MCP</h3>
      <p>${w.gateway.zapierText}</p>
      <div class="actions"><a class="btn btn-quiet" href="${href("/docs/mcp-servers#zapier-mcp")}">${w.gateway.zapierButton}</a></div>
    </article>
    <article class="way">
      <p class="label">${w.gateway.selfLabel}</p>
      <h3>${w.gateway.selfTitle}</h3>
      <p>${w.gateway.selfText}</p>
      <div class="actions"><a class="btn btn-quiet" href="${href("/docs/gateway")}">${w.gateway.selfButton}</a>${deployButton(t.ui.deploy)}</div>
    </article>
  </div>
  <h3 class="sub">${w.gateway.inside}</h3>
  <div class="hub" role="img" aria-label="${w.gateway.diagram}">
    <ul class="hub-col"><li>Notion</li><li>Linear</li><li>Sentry</li><li>GitHub</li><li>${w.gateway.otherServers}</li></ul>
    ${wires(5, false)}
    <div class="hub-core"><img src="/icon.svg" width="56" height="56" alt=""><strong>${w.gateway.yours}</strong><span>${w.gateway.hosted}</span></div>
    ${wires(5, true)}
    <ul class="hub-col"><li>Claude Code</li><li>Codex</li><li>Grok Build</li><li>OpenCode</li><li>${w.gateway.anyClient}</li></ul>
  </div>
  <div class="trio trio-4">
    ${w.gateway.points.map(([title, body]) => `<div><h3>${title}</h3><p>${body}</p></div>`).join("\n    ")}
  </div>
  <div class="pair">
    ${shot("gateway", w.gateway.appAlt, "(max-width: 960px) 100vw, 600px")}
    ${shot("dashboard", w.gateway.dashboardAlt, "(max-width: 960px) 100vw, 600px")}
  </div>
  <p class="after">${more(href("/docs/gateway"), w.gateway.guide)}</p>
</section>
</div>

<section class="section wrap" id="safety" aria-labelledby="safety-h">
  <div class="split-head">
    <h2 id="safety-h">${w.safety.title}</h2>
    <p>${w.safety.text}</p>
  </div>
  <ul class="rules">
    ${w.safety.rules
      .map(([i, title, body]) => `<li>${icon(i)}<h3>${title}</h3><p>${body}</p></li>`)
      .join("")}
  </ul>
  <p class="after">${more(href("/docs/privacy"), w.safety.more)}</p>
</section>

<section class="section wrap cli" id="cli" aria-labelledby="cli-h">
  <div class="feature-copy">
    <h2 id="cli-h">${w.cli.title}</h2>
    <p>${w.cli.text}</p>
    ${more(href("/docs/cli"), w.cli.more)}
  </div>
  <div class="term">
    <div class="term-bar" aria-hidden="true"><i></i><i></i><i></i><span>${w.cli.terminal}</span></div>
    <ul>${commands.map((c, i) => `<li><span class="term-note"># ${w.cli.notes[i]}</span><code><b>nikothine</b>${esc(c.slice(9))}</code></li>`).join("")}</ul>
  </div>
</section>

<section class="section wrap" id="trailer" aria-labelledby="trailer-h">
  <div class="split-head">
    <h2 id="trailer-h">${w.trailer.title}</h2>
    <p>${w.trailer.text}</p>
  </div>
  <div class="video" data-video>
    <video controls preload="none" playsinline poster="${trailer.posterUrl}" width="1280" height="720" aria-label="${w.trailer.label}">
      <source src="${trailer.videoUrl}" type="video/mp4">
      ${ctx.locales.map((l) => `<track kind="subtitles" src="/media/trailer.${l.code}.vtt" srclang="${l.lang}" label="${esc(l.languageName)}"${l === t && l.code !== "en" ? " default" : ""}>`).join("\n      ")}
      <a href="${trailer.videoUrl}">${w.trailer.download}</a>
    </video>
    <button type="button" class="video-play" hidden><span>${icon("play")}${w.trailer.play}</span></button>
  </div>
</section>

<section class="section wrap" id="download" aria-labelledby="download-h">
  <div class="split-head">
    <h2 id="download-h">${w.download.title}</h2>
    <p>${w.download.text(href("/changelog"))}</p>
  </div>
  ${downloadBlock(ctx)}
</section>

<section class="section wrap faq" id="faq" aria-labelledby="faq-h">
  <div>
    <h2 id="faq-h">${w.faqTitle}</h2>
    <p>${w.faqMore(href, site.issues)}</p>
  </div>
  <div class="faq-list">${w.faq(href).map(([q, a]) => `<details><summary>${esc(q)}${icon("plus")}</summary><p>${a}</p></details>`).join("")}</div>
</section>
<section class="closing wrap" aria-labelledby="closing-h">
  <div class="stage">
    <div class="closing-routes" aria-hidden="true">${wires(9, false)}${mark()}${wires(9, true)}</div>
    <h2 id="closing-h">${w.closingTitle}</h2>
    <p>${esc(t.license.short)}${t.period}</p>
    <div class="actions">${macButton(ctx, "btn-l")}<a class="btn btn-l" href="${site.repo}">${github}${w.viewSource}</a></div>
  </div>
</section>
</main>`;
}

/** Curves that join `n` rows to one point in the middle. */
function wires(n, out) {
  const paths = Array.from({ length: n }, (_, i) => {
    const y = ((i + 0.5) / n) * 100;
    const [a, b] = out ? [50, y] : [y, 50];
    return track(`M0 ${a}C55 ${a} 45 ${b} 100 ${b}`);
  }).join("");
  return `<svg class="wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>`;
}
