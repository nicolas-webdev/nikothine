import { esc } from "./html.mjs";
import { icon, more } from "./ui.mjs";
import { agents } from "./config.mjs";

// The moving highlight follows the same curve as the fine track beneath it.
export function track(d) {
  return `<g class="track"><path d="${d}"/><path class="signal" d="${d}" pathLength="100"/></g>`;
}

export function converge() {
  const files = [
    ["CLAUDE.md", 48, 26],
    ["config.toml", 0, 78],
    ["SKILL.md", 76, 130],
    ["mcp.json", 18, 182],
    ["AGENTS.md", 56, 234],
  ];
  const routes = files.map(([name, x, y]) => {
    const width = 49 + name.length * 9;
    const start = x + width;
    return `${track(`M${start} ${y} C${start + 90} ${y} 245 130 354 130`)}
      <g transform="translate(${x} ${y})"><g class="fragment" data-dx="${356 - x}" data-dy="${130 - y}">
        <rect width="${width}" y="-18" height="36" rx="9"/>
        <path d="M14 -8h7l5 5V8H14Z M21 -8v5h5 M17 0h6 M17 4h4"/>
        <text x="36" y="5">${name}</text>
        <circle cx="${width}" r="3.4"/>
      </g></g>`;
  });
  return `<div class="converge" aria-hidden="true">
    <svg viewBox="0 0 462 260" fill="none" focusable="false">
      <g class="orbits">${[64, 86, 108, 130].map((r) => `<circle cx="356" cy="130" r="${r}"/>`).join("")}</g>
      ${routes.join("")}
      ${track("M393 130H452")}
      <circle class="terminal-dot" cx="452" cy="130" r="7"/>
    </svg>
    <img src="/icon.svg" width="88" height="88" alt="">
  </div>`;
}

// The words are in locales/. This is what every language shares.
const layout = [
  { id: "see", shot: "skills", demo: matrix, links: ["/docs/skills", "/docs/mcp-servers", "/docs/guide#review-instructions"] },
  { id: "fix", shot: "repair", demo: repair, more: "/docs/repair" },
  { id: "add", shot: "discover", demo: install, more: "/docs/skills#find-and-install-a-skill" },
  { id: "profiles", shot: "profiles", demo: profiles, more: "/docs/profiles" },
];

export function tour(ctx, shot) {
  const { t, href } = ctx;
  const chapters = layout.map((c) => ({ ...c, ...t.tour[c.id] }));
  const stories = chapters.map((c, i) => `
  <section class="chapter" id="${c.id}" aria-labelledby="${c.id}-h">
    <div class="feature-copy">
      <p class="eyebrow"><span>0${i + 1}</span>${c.label}</p>
      <h2 id="${c.id}-h">${c.title}</h2>
      <p>${c.intro}</p>
      <dl class="defs">${c.details.map(([name, body], n) => `<div><dt>${c.links?.[n] ? more(href(c.links[n]), name) : name}</dt><dd>${body}</dd></div>`).join("")}</dl>
      ${c.note ? `<p class="aside">${c.note}</p>` : ""}
      ${c.more ? more(href(c.more), c.link) : ""}
    </div>
    <div class="scene">
      ${shot(c.shot, c.alt, "(max-width: 960px) 94vw, 700px")}
      <div class="example" aria-hidden="true">${c.demo(t.tour.demo)}</div>
    </div>
  </section>`);
  return `<div class="tour wrap">
    <div class="chapters">${stories.join("")}</div>
    <div class="showcase">
      <div class="screens"></div>
      <nav aria-label="${t.tour.label}">${chapters.map((c) => `<a href="#${c.id}">${c.label}</a>`).join("")}</nav>
    </div>
  </div>`;
}

// Decorative, enlarged examples. The actual app images and explanations stand alone.
function matrix(d) {
  const rows = ["code-review", "test-first", "debugging"];
  const columns = agents.managed.slice(0, 3);
  return `<div class="matrix"><span>${d.skill}</span>${columns.map((a) => `<span>${esc(a.name)}</span>`).join("")}
    ${rows.map((name) => `<b>${name}</b>${'<i class="on"></i>'.repeat(columns.length)}`).join("")}</div>`;
}

function repair(d) {
  return `<div class="repair">
    <b>~/.fx/AGENTS.md</b>
    <div class="diff"><del><span>− </span>${d.removed}</del><ins>+ ${d.added}</ins></div>
    <div class="receipt"><span>${d.preview}</span><span>${icon("check")}${d.applied}</span><span>${icon("undo")}${d.restored}</span></div>
  </div>`;
}

function install() {
  return `<div class="fan"><b>${icon("branch")} api-review</b>
    <svg class="wires" viewBox="0 0 100 90" preserveAspectRatio="none">${[15,45,75].map((y) => track(`M0 45C50 45 50 ${y} 100 ${y}`)).join("")}</svg>
    <div>${agents.managed.slice(0,3).map((a) => `<span>${esc(a.name)}${icon("check")}</span>`).join("")}</div></div>`;
}

function profiles(d) {
  return `<div class="switches"><div><b>${d.setups[0]}</b><b>${d.setups[1]}</b></div>
    <span>frontend-design<i></i></span><span>docs-writing<i></i></span><span>web-research<i></i></span></div>`;
}
