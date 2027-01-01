import { site, downloads, releaseFiles, license } from "./config.mjs";
import { esc } from "./html.mjs";
import { icon, command } from "./ui.mjs";
import { githubUrl } from "./links.mjs";

const firstLaunch = `<div class="note" id="first-launch">
  ${icon("info")}
  <div>
    <h3>First launch from the disk image</h3>
    <p>Apple has not notarized the Mac build, so macOS stops it the first time you open it. Open <strong>System Settings → Privacy &amp; Security</strong>, scroll down and choose <strong>Open Anyway</strong>. You only do this once.</p>
    <p>Installing with the command above skips this step. <a href="/docs/getting-started#first-launch-from-a-manual-download">See each step</a>.</p>
  </div>
</div>`;

export function downloadBlock({ full = false } = {}) {
  const cards = downloads
    .map(
      (d) => `<section class="platform" aria-labelledby="dl-${d.id}">
      <header>${icon(d.icon)}<div><h3 id="dl-${d.id}">${d.title}</h3><p>${d.needs}</p></div></header>
      <p class="platform-what">${d.includes}</p>
      <ul>${d.files
        .map(
          (f) => `<li><a class="file${f.primary ? " file-main" : ""}" href="${site.download(f.asset)}"><span><strong>${f.label}</strong><small>${full ? `<code>${f.asset}</code>` : f.note}</small></span>${icon("download")}</a></li>`,
        )
        .join("")}</ul>
    </section>`,
    )
    .join("");

  const extra = full
    ? `<div class="dl-extra">
    <section>
      <h2>Installer options</h2>
      <p>The installer picks the build for your chip, puts the app in <code>/Applications</code> (or <code>~/Applications</code>) and the command in <code>~/.local/bin</code>. On Linux it installs only the command. <a href="${githubUrl("scripts/install.sh")}">Read the script</a> before you run it.</p>
      <dl class="flags">
        <div><dt>Only the command-line tool</dt><dd>${command(site.installWith("--cli-only"), "Copy command for the command-line tool only")}</dd></div>
        <div><dt>A specific version</dt><dd>${command(site.installWith(`--version ${site.version}`), "Copy command for a specific version")}</dd></div>
        <div><dt>Remove nikothine</dt><dd>${command(site.installWith("--uninstall"), "Copy uninstall command")}</dd></div>
      </dl>
    </section>
    <section>
      <h2>Check a download</h2>
      <p>Every release lists checksums. Downloaded builds update from signed GitHub releases, and you can roll an update back. <a href="/docs/updates">How updates work</a>.</p>
      <ul class="plain-files">${releaseFiles.map((f) => `<li><a href="${site.download(f.asset)}"><code>${f.asset}</code></a><span>${f.note}</span></li>`).join("")}</ul>
      ${command("shasum -a 256 -c SHA256SUMS --ignore-missing", "Copy checksum command")}
    </section>
    <section>
      <h2>Build from source</h2>
      <p>You need Rust, Node.js and pnpm. Builds from source follow the <code>main</code> branch for updates.</p>
      <div class="code"><pre tabindex="0"><code>${esc(`git clone ${site.repo}.git\ncd ${site.repoName}\npnpm install\npnpm --dir apps/desktop tauri build\ncargo install --locked --path crates/cli`)}</code></pre><button type="button" class="copy" data-copy hidden>Copy</button></div>
    </section>
  </div>`
    : "";

  return `<div class="dl">
    <div class="dl-cmd"><p class="dl-label">Install on macOS or Linux with one command</p>${command(site.install)}</div>
    <p class="dl-hint">Not sure which Mac you have? Open <strong>Apple menu → About This Mac</strong>. It names either an Apple chip or an Intel processor.</p>
    <div class="platforms">${cards}</div>
    ${firstLaunch}
    <p class="dl-foot">${esc(license.short)}. There is no build for Windows. ${full ? `<a href="${site.releases}">All releases</a>` : `<a href="/download">Checksums, installer options and building from source</a>`}</p>
    ${extra}
  </div>`;
}
