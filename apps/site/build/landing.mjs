import { site, license, agents, trailer } from "./config.mjs";
import { esc, list } from "./html.mjs";
import { icon, mark, command, macButton, more, github, deployButton } from "./ui.mjs";
import { converge, tour, track } from "./tour.mjs";
import { downloadBlock } from "./download.mjs";

const managed = agents.managed.map((a) => a.name);

const faq = [
  ["What does nikothine do?", "It reads the folders and settings files your coding agents use and shows which skills, MCP servers and instructions each one loads. From there you can repair known problems, add a skill to several agents at once, group skills into profiles and keep your machines in step."],
  ["Which agents does it support?", `It manages ${list(managed)}. It can inspect ${list(agents.readOnly)} without changing them. Turning MCP servers on and off works for ${list(agents.mcpSwitching)}.`],
  ["Will it change my files without asking?", "No. Scanning only reads, and changes are previewed first. Turning a single skill on or off applies at once and one more click reverses it. <strong>Activity → History</strong> keeps an undo for the file changes nikothine makes. If you turn on GitHub sync, a few low-risk changes such as profile edits move automatically."],
  ["Do I need an account? Does it send my data anywhere?", `There is no nikothine account and no telemetry. By default the only connection is an update check to GitHub. Anything else happens when you use a feature that needs it, such as GitHub sync or a search in Discover. <a href="/docs/privacy">See what leaves your machine</a>.`],
  ["Which computers does it run on?", "The desktop app runs on macOS 13 or later, on Apple silicon or Intel. Linux on arm64 and x64 gets the command-line tool, which also lets the Mac app manage that machine over SSH. There is no Windows build."],
  ["Why does macOS warn me the first time I open it?", "The Mac build is not notarized by Apple. Open <strong>System Settings → Privacy &amp; Security</strong> and choose <strong>Open Anyway</strong>. If you install with the command on this page, you skip that step."],
  ["Do I need the gateway?", `No. Shared connectors are optional. You can use the ready-made <a href="/docs/mcp-servers#zapier-mcp">Zapier MCP</a> without hosting anything, or <a href="/docs/gateway">host the gateway yourself</a>. Everything else in nikothine works without either.`],
  ["How do updates work?", `Downloaded builds update from signed GitHub releases, and you can roll back to the previous version. Builds from source follow the <code>main</code> branch. <a href="/docs/updates">More about updates</a>.`],
  [license.question, `${esc(license.answer)} <a href="${license.url}">Read the license</a> or <a href="${site.repo}">browse the source</a>.`],
];

const eyebrow = (n, text) => `<p class="eyebrow"><span>${n}</span>${text}</p>`;

export function landing({ assets }) {
  const shot = (name, alt, sizes = "(max-width: 1240px) 100vw, 1200px") => `<div class="shot">${assets.shot(name, { alt, sizes })}</div>`;
  const [first, second] = site.headline.split(/(?<=\.) /);

  const ledger = agents.managed
    .map((a) => `<tr><th scope="row">${a.name}</th><td><code>${a.skills}</code></td><td><code>${a.rules}</code></td><td><code>${a.mcp}</code></td></tr>`)
    .join("");

  const cli = [
    ["nikothine scan", "List agents, skills and what each agent loads"],
    ["nikothine usage", "Count how often each skill was used"],
    ["nikothine fix", "Find problems that have a known repair"],
    ["nikothine add code-review codex", "Preview giving Codex a skill another agent has"],
    ["nikothine sync code-review --apply", "Make every copy of a skill the same"],
    ["nikothine profile on Writing claude codex", "Preview turning on a profile"],
    ["nikothine undo", "List changes you can take back"],
  ];

  return `<main id="main">
<section class="hero wrap">
  <div class="hero-head">
    <a class="pill" href="/changelog"><span class="dot"></span>Version ${esc(site.version)}<span class="pill-sep">What changed</span>${icon("arrow")}</a>
    <h1><span>${esc(first)}</span> <span>${esc(second ?? "")}</span></h1>
    ${converge()}
  </div>
  <div class="hero-row">
    <div class="hero-copy"><p class="lede">${esc(site.subhead)}</p><p class="oss"><a href="${site.repo}">${github}${esc(license.kind)}</a><span aria-hidden="true">·</span><a href="${license.url}">${esc(license.name)}</a></p></div>
    <div class="hero-act">
      <div class="actions">${macButton("btn-l")}<a class="btn btn-quiet btn-l" href="/docs/getting-started">Read the docs</a></div>
      ${command(site.install)}
      <p class="fine">macOS 13 or later on Apple silicon or Intel. The command picks the right build. <a href="/download">Linux and other downloads</a></p>
    </div>
  </div>
</section>

<div class="stage-wrap">
  <div class="stage">
    <div class="shot shot-hero">${assets.shot("home", { alt: "The Home screen of nikothine, showing the state of the setup, the next thing to do and each coding agent", sizes: "(max-width: 1320px) 94vw, 1200px", eager: true })}</div>
  </div>
</div>

<section class="agents wrap" aria-labelledby="agents-h">
  <h2 id="agents-h" class="label">Works with the agents you already run</h2>
  <ul class="agent-row">${agents.managed.map((a) => `<li><span class="agent-name">${a.name}</span><code>${a.home}</code></li>`).join("")}</ul>
  <p class="fine">Also inspects ${list(agents.readOnly)}, read-only. <a href="/docs/guide#supported-agents">What works in each agent</a></p>
</section>

<section class="section wrap problem" aria-labelledby="problem-h">
  <div class="split-head">
    <h2 id="problem-h">Every agent keeps its setup somewhere else.</h2>
    <p>The same skill ends up in three folders, and one copy falls behind. A server you added for one agent is missing in the next. Grok Build and OpenCode also read Claude Code's skills, so a change for one agent can reach another. Finding out what actually loads means opening a lot of hidden files.</p>
  </div>
  <div class="ledger">
    <table>
      <caption class="sr">Where each agent keeps its personal skills, instructions and MCP servers</caption>
      <thead><tr><th scope="col">Agent</th><th scope="col">Skills</th><th scope="col">Instructions</th><th scope="col">MCP servers</th></tr></thead>
      <tbody>${ledger}</tbody>
    </table>
    <div class="ledger-sum">${mark()}<p>One place to see all of it.</p></div>
  </div>
</section>

<div id="features">
${tour(shot)}

<section class="band" id="sync" aria-labelledby="sync-h">
  <div class="wrap">
    <div class="split-head">
      <div>${eyebrow("05", "Sync")}<h2 id="sync-h">The same setup on every machine.</h2></div>
      <p>Pick the way that fits. Keep your Macs in step through a repository you own, or reach into another machine directly over SSH.</p>
    </div>
    <div class="ways">
      <article class="way">
        <div class="flow" aria-hidden="true"><span>${icon("laptop")}</span><i></i><span class="flow-mid">${icon("lock")}</span><i></i><span>${icon("laptop")}</span></div>
        <h3>Through your private GitHub repository</h3>
        <p>Profiles and your own skills follow you between Macs. Profile edits move by themselves, while new skills and changes to files on this Mac wait for your review. When both sides changed, you compare and choose.</p>
        ${more("/docs/sync#sync-macs-through-github", "GitHub sync")}
      </article>
      <article class="way">
        <div class="flow" aria-hidden="true"><span>${icon("laptop")}</span><i class="flow-ssh" data-label="ssh"></i><span>${icon("server")}</span></div>
        <h3>Directly over SSH</h3>
        <p>Open another Mac or a Linux machine from the sidebar and work on it as if it were local. Compare two machines and copy over what one of them is missing. Credentials are never copied.</p>
        ${more("/docs/machines", "Other machines")}
      </article>
        ${shot("sync", "The GitHub sync screen, listing changes to upload and download for review", "(max-width: 960px) 100vw, 760px")}
    </div>
  </div>
</section>

<section class="section wrap" id="gateway" aria-labelledby="gateway-h">
  <div class="split-head">
    <div>${eyebrow("06", "Shared connectors")}<h2 id="gateway-h">Connect an app once. Every agent can use it.</h2></div>
    <p>Share the same app sign-ins across agents and machines. Use a ready-made service or host your own. Both are optional.</p>
  </div>
  <div class="options">
    <article class="way">
      <p class="label">Ready-made</p>
      <h3>Zapier MCP</h3>
      <p>Nothing to host. nikothine adds Zapier to the agents you choose, and you manage your apps in Zapier. Every agent on a Zapier server gets the same actions, and Zapier's own terms and billing apply.</p>
      <div class="actions"><a class="btn btn-quiet" href="/docs/mcp-servers#zapier-mcp">Set up Zapier MCP</a></div>
    </article>
    <article class="way">
      <p class="label">Self-hosted</p>
      <h3>Your own gateway</h3>
      <p>Run it with Docker, on your own server or through a one-click cloud deploy. You choose what each agent may do, and no tokens end up in agent settings.</p>
      <div class="actions"><a class="btn btn-quiet" href="/docs/gateway">Set up a gateway</a>${deployButton()}</div>
    </article>
  </div>
  <h3 class="sub">Inside the gateway</h3>
  <div class="hub" role="img" aria-label="Diagram: Notion, Linear, Sentry, GitHub and other MCP servers connect to your gateway, which serves Claude Code, Codex, Grok Build and other agents">
    <ul class="hub-col"><li>Notion</li><li>Linear</li><li>Sentry</li><li>GitHub</li><li>Other MCP servers</li></ul>
    ${wires(5, false)}
    <div class="hub-core"><img src="/icon.svg" width="56" height="56" alt=""><strong>Your gateway</strong><span>hosted by you</span></div>
    ${wires(5, true)}
    <ul class="hub-col"><li>Claude Code</li><li>Codex</li><li>Grok Build</li><li>OpenCode</li><li>Any MCP client</li></ul>
  </div>
  <div class="trio trio-4">
    <div><h3>Per-agent access</h3><p>Access is denied until you grant it. Limit it to reading, or to resources such as <code>acme/*</code>.</p></div>
    <div><h3>Approvals</h3><p>Require your approval for destructive tools, all writes or every call.</p></div>
    <div><h3>One address</h3><p>Add your gateway's <code>/mcp</code> address to Claude, ChatGPT, Grok Build or any MCP client.</p></div>
    <div><h3>Many services</h3><p>Most services in the catalog connect with a sign-in. You can also add other remote MCP servers.</p></div>
  </div>
  <div class="pair">
    ${shot("gateway", "Shared connectors in the nikothine app", "(max-width: 960px) 100vw, 600px")}
    ${shot("dashboard", "Connectors in the gateway dashboard", "(max-width: 960px) 100vw, 600px")}
  </div>
  <p class="after">${more("/docs/gateway", "Read the gateway guide")}</p>
</section>
</div>

<section class="section wrap" id="safety" aria-labelledby="safety-h">
  <div class="split-head">
    <h2 id="safety-h">Careful with your files. Quiet about your data.</h2>
    <p>A tool that edits your agent settings should be easy to check. These rules hold across the app and the command line.</p>
  </div>
  <ul class="rules">
    ${[
      ["eye", "Scanning only reads", "Looking at your setup never changes it. The only commands a scan may run are version checks."],
      ["hand", "You see changes first", "Repairs, installs and copies show a preview. Commands run in a visible terminal only after you click."],
      ["undo", "Undo is built in", "nikothine keeps a private copy of what it replaced. Undo refuses to overwrite work you did since."],
      ["user", "No account, no telemetry", "There is nothing to sign up for, and nikothine reports no usage."],
      ["key", "Secrets stay out of view", "Environment and header values are hidden, and credentials are not copied between machines."],
      ["shield", "Signed updates", "Downloaded builds check an ed25519 signature before they update, and can roll back."],
    ]
      .map(([i, t, d]) => `<li>${icon(i)}<h3>${t}</h3><p>${d}</p></li>`)
      .join("")}
  </ul>
  <p class="after">${more("/docs/privacy", "Read about privacy")}</p>
</section>

<section class="section wrap cli" id="cli" aria-labelledby="cli-h">
  <div class="feature-copy">
    <h2 id="cli-h">It works in the terminal too.</h2>
    <p>The <code>nikothine</code> command uses the same engine as the app. Repairs and copies only show a preview until you add <code>--apply</code>, and <code>--json</code> gives output for scripts.</p>
    ${more("/docs/cli", "Command reference")}
  </div>
  <div class="term">
    <div class="term-bar" aria-hidden="true"><i></i><i></i><i></i><span>Terminal</span></div>
    <ul>${cli.map(([c, d]) => `<li><span class="term-note"># ${d}</span><code><b>nikothine</b>${esc(c.slice(9))}</code></li>`).join("")}</ul>
  </div>
</section>

<section class="section wrap" id="trailer" aria-labelledby="trailer-h">
  <div class="split-head">
    <h2 id="trailer-h">See it in motion.</h2>
    <p>A short tour of the app. The video loads only when you press play.</p>
  </div>
  <div class="video" data-video>
    <video controls preload="none" playsinline poster="${trailer.posterUrl}" width="1280" height="720" aria-label="nikothine trailer">
      <source src="${trailer.videoUrl}" type="video/mp4">
      <a href="${trailer.videoUrl}">Download the trailer</a>
    </video>
    <button type="button" class="video-play" hidden><span>${icon("play")}Play trailer</span></button>
  </div>
</section>

<section class="section wrap" id="download" aria-labelledby="download-h">
  <div class="split-head">
    <h2 id="download-h">Get nikothine.</h2>
    <p>Version ${esc(site.version)}. The installer sets up the app and the command together. <a href="/changelog">See what changed</a>.</p>
  </div>
  ${downloadBlock()}
</section>

<section class="section wrap faq" id="faq" aria-labelledby="faq-h">
  <div>
    <h2 id="faq-h">Questions</h2>
    <p>Something else? Read the <a href="/docs/faq">full FAQ</a> or <a href="${site.issues}">open an issue</a>.</p>
  </div>
  <div class="faq-list">${faq.map(([q, a]) => `<details><summary>${esc(q)}${icon("plus")}</summary><p>${a}</p></details>`).join("")}</div>
</section>
<section class="closing wrap" aria-labelledby="closing-h">
  <div class="stage">
    <div class="closing-routes" aria-hidden="true">${wires(9, false)}${mark()}${wires(9, true)}</div>
    <h2 id="closing-h">One setup.</h2>
    <p>${esc(license.short)}.</p>
    <div class="actions">${macButton("btn-l")}<a class="btn btn-l" href="${site.repo}">${github}View source</a></div>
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
