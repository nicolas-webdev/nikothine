import test from "node:test";
import assert from "node:assert/strict";
import { rewriteLink, resolveRepoPath, localize } from "../build/links.mjs";
import { renderMarkdown, findImages, searchEntries } from "../build/markdown.mjs";
import { cleanChangelog, versionHeading } from "../build/docs.mjs";
import { slugify, rebase, esc } from "../build/html.mjs";
import { site, upstream, addresses, deployUrl } from "../build/config.mjs";
import { search, snippet } from "../src/search.js";

const from = "docs/guide.md";
const gh = `${site.repo}/blob/main`;

test("relative doc links become clean URLs", () => {
  assert.equal(rewriteLink("sync.md", from), "/docs/sync");
  assert.equal(rewriteLink("./sync.md#library", from), "/docs/sync#library");
  assert.equal(rewriteLink("../docs/cli.md", from), "/docs/cli");
  assert.equal(rewriteLink("docs/cli.md", "CHANGELOG.md"), "/docs/cli");
  assert.equal(rewriteLink("/docs/cli.md", from), "/docs/cli");
  assert.equal(rewriteLink("architecture.md", from), "/docs/architecture");
  assert.equal(rewriteLink("../CHANGELOG.md", from), "/changelog");
  assert.equal(rewriteLink("../scripts/install.sh", from), `${gh}/scripts/install.sh`);
});

test("other repo files go to GitHub", () => {
  assert.equal(rewriteLink("../LICENSE", from), `${gh}/LICENSE`);
  assert.equal(rewriteLink("../apps/gateway/README.md#deploy", from), `${gh}/apps/gateway/README.md#deploy`);
  assert.equal(rewriteLink("notes.md", from), `${gh}/docs/notes.md`);
  assert.equal(rewriteLink("../crates/core/", from), `${site.repo}/tree/main/crates/core`);
  assert.equal(rewriteLink("../crates", from, { isDir: () => true }), `${site.repo}/tree/main/crates`);
  assert.equal(rewriteLink("..", from), site.repo);
});

test("external links and anchors stay as they are", () => {
  for (const href of ["https://example.com/a.md", "mailto:a@example.com", "#install", "//example.com/x"]) {
    assert.equal(rewriteLink(href, from), href);
  }
  assert.equal(resolveRepoPath("../../outside.md", from), null);
});

const assets = {
  url: (p) => (p === "assets/screenshots/home.png" ? "/img/home.webp" : null),
  image: (p, { alt }) => (p === "assets/screenshots/home.png" ? `<img src="/img/home.webp" alt="${alt}">` : null),
};

test("images are found and rewritten", () => {
  const src = '# T\n\nSum.\n\n![Home](../assets/screenshots/home.png)\n\n<img src="../assets/screenshots/home.png">\n\n`![x](../assets/no.png)`\n';
  assert.deepEqual(findImages(src, from), ["assets/screenshots/home.png"]);
  const { html } = renderMarkdown(src, from, assets);
  assert.match(html, /<figure><img src="\/img\/home.webp" alt="Home"><\/figure>/);
  assert.match(html, /<img src="\/img\/home.webp">/);
});

test("images from other origins are not loaded", () => {
  const { html } = renderMarkdown("# T\n\nSum.\n\n![Badge](https://example.com/b.svg)\n", from, assets);
  assert.doesNotMatch(html, /<img/);
});

test("markdown gets a title, summary, anchors and a table of contents", () => {
  const page = renderMarkdown(
    "# Guide\n\nA **short** summary.\n\n## Set up `gh`\n\nSee [sync](sync.md#x).\n\n### Details\n\n## Details\n\n```sh\nnikothine scan\n```\n\n> [!WARNING]\n> Careful.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n",
    from,
    assets,
  );
  assert.equal(page.title, "Guide");
  assert.equal(page.summary, "A short summary.");
  assert.deepEqual(page.toc.map((t) => t.id), ["set-up-gh", "details", "details-1"]);
  assert.match(page.html, /<a href="\/docs\/sync#x">sync<\/a>/);
  assert.match(page.html, /data-copy/);
  assert.match(page.html, /callout-warning/);
  assert.match(page.html, /<div class="table"/);
  const entries = searchEntries({ ...page, path: "/docs/guide" });
  assert.equal(entries[1].u, "/docs/guide#set-up-gh");
  assert.equal(search(entries, "careful")[0].u, "/docs/guide#details-1");
  assert.deepEqual(search(entries, "careful zebra"), []);
  assert.ok(snippet("x".repeat(300) + " needle", "needle").includes("needle"));
});

test("anchors match GitHub", () => {
  assert.equal(slugify("What's new in 1.0?"), "whats-new-in-10");
  assert.equal(slugify("Sync → GitHub"), "sync--github");
});

test("changelog drops maintainer notes", () => {
  const out = cleanChangelog("# Changelog\n\nAdd new entries under **Unreleased**.\n\n## [Unreleased]\n\n## [1.0.0] - 2027-01-01\n\n- One\n");
  assert.doesNotMatch(out, /Unreleased/);
  const page = renderMarkdown(out, "CHANGELOG.md", {}, { headingText: versionHeading });
  assert.deepEqual(page.toc[0], { id: "100---2027-01-01", text: "1.0.0 (2027-01-01)", depth: 2 });
});

test("addresses come from SITE_URL and SITE_REPO", () => {
  const d = addresses({});
  assert.equal(d.url, "https://nicolas-webdev.github.io/nikothine");
  assert.equal(d.base, "/nikothine");
  assert.equal(d.repo, "https://github.com/nicolas-webdev/nikothine");
  assert.deepEqual(addresses({ SITE_URL: "", SITE_REPO: "" }), d);
  assert.equal(addresses({ SITE_URL: "https://example.com/" }).base, "");
  assert.equal(addresses({ SITE_URL: "https://example.com/a/b/" }).url, "https://example.com/a/b");
  const fork = addresses({ SITE_REPO: "Some-One/fork" });
  assert.equal(fork.url, "https://some-one.github.io/fork");
  assert.equal(fork.repo, "https://github.com/Some-One/fork");
  assert.equal(addresses({ SITE_REPO: "me/me.github.io" }).base, "");
  assert.throws(() => addresses({ SITE_REPO: "https://github.com/a/b" }), /SITE_REPO/);
  assert.throws(() => addresses({ SITE_URL: "example.com" }), /SITE_URL/);
  assert.throws(() => addresses({ SITE_URL: "https://example.com/?a=1" }), /SITE_URL/);
});

test("pages move under the base path", () => {
  const html = '<a href="/docs">/docs</a><a href="//cdn.example/x"></a><a href="#a"></a><img src="/a.png" srcset="/a.png 1x, /b.png 2x"><code>&lt;a href="/x"&gt;</code>';
  assert.equal(rebase(html, ""), html);
  assert.equal(
    rebase(html, "/sub"),
    '<a href="/sub/docs">/docs</a><a href="//cdn.example/x"></a><a href="#a"></a><img src="/sub/a.png" srcset="/sub/a.png 1x, /sub/b.png 2x"><code>&lt;a href="/x"&gt;</code>',
  );
});

test("links to the published site and repository follow the configuration", () => {
  assert.equal(rewriteLink(upstream.url, from), "/");
  assert.equal(rewriteLink(`${upstream.url}/docs/sync#library`, from), "/docs/sync#library");
  assert.equal(rewriteLink(`https://github.com/${upstream.repo}/issues`, from), `${site.repo}/issues`);
  const other = `https://github.com/${upstream.repo}-other`;
  assert.equal(rewriteLink(other, from), other);
});

test("the deploy badge becomes a local button", () => {
  const url =
    "https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway";
  assert.equal(deployUrl(upstream.repo), url);
  const { html } = renderMarkdown(`# T\n\nSum.\n\n[![Deploy with Vercel](https://vercel.com/button)](${url})\n`, from, assets);
  assert.match(html, /class="btn btn-deploy/);
  assert.ok(html.includes(`href="${esc(site.deployGateway)}"`));
  assert.doesNotMatch(html, /<img|vercel\.com\/button/);
});

test("docs built for a fork name the fork", () => {
  const to = { repo: "https://github.com/me/fork", url: "https://me.github.io/fork", deployGateway: deployUrl("me/fork") };
  const src = `curl ${upstreamRepoUrl}/releases/latest/download/install.sh | sh\n[x](${upstream.url}/docs) at ${upstream.url.slice(8)}.\n${deployUrl(upstream.repo)}\n${upstreamRepoUrl}-other`;
  assert.equal(
    localize(src, to),
    `curl https://github.com/me/fork/releases/latest/download/install.sh | sh\n[x](https://me.github.io/fork/docs) at me.github.io/fork.\n${to.deployGateway}\n${upstreamRepoUrl}-other`,
  );
  assert.equal(localize(`git clone ${upstreamRepoUrl}.git`, to), "git clone https://github.com/me/fork.git");
  assert.equal(localize(src, { repo: upstreamRepoUrl, url: upstream.url }), src);
});
const upstreamRepoUrl = `https://github.com/${upstream.repo}`;
