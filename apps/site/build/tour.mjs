import { esc, list } from "./html.mjs";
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

const chapters = [
  {
    id: "see", label: "See", title: "Know what each agent loads.",
    intro: "nikothine reads the same folders your agents read. See which copy of each skill loads, why an agent skips it and how often you use it.",
    details: [
      ["Skills", "Trace a skill back to its source and see where each copy lives.", "/docs/skills"],
      ["MCP servers", "Find every registration by agent and file. Header and environment values stay hidden.", "/docs/mcp-servers"],
      ["Instructions", "See the rules each agent reads and their estimated size in tokens.", "/docs/guide#review-instructions"],
    ],
    shot: "skills", alt: "Skills sorted by use, with a column for each agent",
    demo: matrix,
  },
  {
    id: "fix", label: "Fix", title: "Preview the repair. Keep the undo.",
    intro: "Find broken links, instructions loaded twice and copies that drifted apart. Known problems come with a built-in repair.",
    details: [
      ["Review", "See why it matters and which lines will change."],
      ["Apply", "If a file changed since the preview, the repair stops."],
      ["Undo", "Take it back right away, or later from History."],
    ],
    note: "For anything else, ask Claude Code, Codex or Grok Build for a proposal. Nothing changes until you accept it.",
    link: more("/docs/repair", "How repairs work"),
    shot: "repair", alt: "A preview of the changes to an outdated copy of an instructions file",
    demo: repair,
  },
  {
    id: "add", label: "Add once", title: "Find it once.<br>Add it everywhere.",
    intro: "Search skills.sh or the official MCP registry, or paste a repository, a link or MCP JSON. Pick the agents that should get it and confirm a single change.",
    details: [
      ["Look before you install", "Review every file in a skill at one GitHub commit, with checks for known risky patterns."],
      ["Fill the gaps", "Give an MCP server you already use to the agents that lack it."],
      ["One undo", "Remove the skill from all of them again."],
    ],
    link: more("/docs/skills#find-and-install-a-skill", "Adding skills"),
    shot: "discover", alt: "Discover search for skills and MCP servers",
    demo: install,
  },
  {
    id: "profiles", label: "Profiles", title: "Switch a whole setup for the task at hand.",
    intro: "Save the skills you use for frontend work, writing or a release as a profile. Turn them on together, or keep only those and turn the rest off.",
    details: [
      ["Skill profiles", "Compare two profiles, or export them to one file to share."],
      ["Server sets", `Choose which MCP servers are on for ${list(agents.mcpSwitching)}.`],
      ["Snapshots", "Record your current switches and restore them later, here or on another machine."],
    ],
    link: more("/docs/profiles", "Profiles and snapshots"),
    shot: "profiles", alt: "Saved profiles with the skills loaded per agent",
    demo: profiles,
  },
];

export function tour(shot) {
  const stories = chapters.map((c, i) => `
  <section class="chapter" id="${c.id}" aria-labelledby="${c.id}-h">
    <div class="feature-copy">
      <p class="eyebrow"><span>0${i + 1}</span>${c.label}</p>
      <h2 id="${c.id}-h">${c.title}</h2>
      <p>${c.intro}</p>
      <dl class="defs">${c.details.map(([name, body, link]) => `<div><dt>${link ? more(link, name) : name}</dt><dd>${body}</dd></div>`).join("")}</dl>
      ${c.note ? `<p class="aside">${c.note}</p>` : ""}
      ${c.link ?? ""}
    </div>
    <div class="scene">
      ${shot(c.shot, c.alt, "(max-width: 960px) 94vw, 700px")}
      <div class="example" aria-hidden="true">${c.demo()}</div>
    </div>
  </section>`);
  return `<div class="tour wrap">
    <div class="chapters">${stories.join("")}</div>
    <div class="showcase">
      <div class="screens"></div>
      <nav aria-label="Feature tour">${chapters.map((c) => `<a href="#${c.id}">${c.label}</a>`).join("")}</nav>
    </div>
  </div>`;
}

// Decorative, enlarged examples. The actual app images and explanations stand alone.
function matrix() {
  const rows = ["code-review", "test-first", "debugging"];
  const columns = agents.managed.slice(0, 3);
  return `<div class="matrix"><span>Skill</span>${columns.map((a) => `<span>${esc(a.name)}</span>`).join("")}
    ${rows.map((name) => `<b>${name}</b>${'<i class="on"></i>'.repeat(columns.length)}`).join("")}</div>`;
}

function repair() {
  return `<div class="repair">
    <b>~/.fx/AGENTS.md</b>
    <div class="diff"><del><span>− </span>Run the full test suite before every commit.</del><ins>+ Run the tests for the code you touched.</ins></div>
    <div class="receipt"><span>Preview repair</span><span>${icon("check")}Repair applied</span><span>${icon("undo")}Original restored</span></div>
  </div>`;
}

function install() {
  return `<div class="fan"><b>${icon("branch")} api-review</b>
    <svg class="wires" viewBox="0 0 100 90" preserveAspectRatio="none">${[15,45,75].map((y) => track(`M0 45C50 45 50 ${y} 100 ${y}`)).join("")}</svg>
    <div>${agents.managed.slice(0,3).map((a) => `<span>${esc(a.name)}${icon("check")}</span>`).join("")}</div></div>`;
}

function profiles() {
  return `<div class="switches"><div><b>Frontend</b><b>Writing</b></div>
    <span>frontend-design<i></i></span><span>docs-writing<i></i></span><span>web-research<i></i></span></div>`;
}
