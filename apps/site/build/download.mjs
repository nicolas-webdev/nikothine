import { site, downloads, releaseFiles } from "./config.mjs";
import { esc } from "./html.mjs";
import { icon, command } from "./ui.mjs";
import { githubUrl } from "./links.mjs";

const firstLaunch = ({ t, href }) => {
  const w = t.download;
  return `<div class="note" id="first-launch">
  ${icon("info")}
  <div>
    <h3>${w.firstLaunch.title}</h3>
    <p>${w.firstLaunch.text}</p>
    <p>${w.firstLaunch.skip}${t.sentenceSpace}<a href="${href("/docs/getting-started#first-launch-from-a-manual-download")}">${w.firstLaunch.steps}</a>${t.period}</p>
  </div>
</div>`;
};

export function downloadBlock(ctx, { full = false } = {}) {
  const { t, href } = ctx;
  const w = t.download;
  const cards = downloads
    .map((download) => {
      const d = w.platform(download);
      return `<section class="platform" aria-labelledby="dl-${d.id}">
      <header>${icon(d.icon)}<div><h3 id="dl-${d.id}">${d.title}</h3><p>${d.needs}</p></div></header>
      <p class="platform-what">${d.includes}</p>
      <ul>${d.files
        .map(w.file)
        .map(
          (f) => `<li><a class="file${f.primary ? " file-main" : ""}" href="${site.download(f.asset)}"><span><strong>${f.label}</strong><small>${full ? `<code>${f.asset}</code>` : f.note}</small></span>${icon("download")}</a></li>`,
        )
        .join("")}</ul>
    </section>`;
    })
    .join("");

  const flag = ([name, label], flags) => `<div><dt>${name}</dt><dd>${command(site.installWith(flags), label)}</dd></div>`;
  const extra = full
    ? `<div class="dl-extra">
    <section>
      <h2>${w.options}</h2>
      <p>${w.optionsText} ${w.readScript(githubUrl("scripts/install.sh"))}</p>
      <dl class="flags">
        ${flag(w.flags.cli, "--cli-only")}
        ${flag(w.flags.version, `--version ${site.version}`)}
        ${flag(w.flags.remove, "--uninstall")}
      </dl>
    </section>
    <section>
      <h2>${w.check}</h2>
      <p>${w.checkText}${t.sentenceSpace}<a href="${href("/docs/updates")}">${w.howUpdates}</a>${t.period}</p>
      <ul class="plain-files">${releaseFiles.map((f) => `<li><a href="${site.download(f.asset)}"><code>${f.asset}</code></a><span>${w.releaseNote(f)}</span></li>`).join("")}</ul>
      ${command("shasum -a 256 -c SHA256SUMS --ignore-missing", w.copyChecksum)}
    </section>
    <section>
      <h2>${w.build}</h2>
      <p>${w.buildText}</p>
      <div class="code"><pre tabindex="0"><code>${esc(`git clone ${site.repo}.git\ncd ${site.repoName}\npnpm install\npnpm --dir apps/desktop tauri build\ncargo install --locked --path crates/cli`)}</code></pre><button type="button" class="copy" data-copy hidden>${t.ui.copy}</button></div>
    </section>
  </div>`
    : "";

  return `<div class="dl">
    <div class="dl-cmd"><p class="dl-label">${w.commandLabel}</p>${command(site.install, t.ui.copyInstall)}</div>
    <p class="dl-hint">${w.hint}</p>
    <div class="platforms">${cards}</div>
    ${firstLaunch(ctx)}
    <p class="dl-foot">${esc(t.license.short)}${t.period}${t.sentenceSpace}${w.noWindows}${t.sentenceSpace}${full ? `<a href="${site.releases}">${w.allReleases}</a>` : `<a href="${href("/download")}">${w.more}</a>`}</p>
    ${extra}
  </div>`;
}
