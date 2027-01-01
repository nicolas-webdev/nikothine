# nikothine website

English · [日本語](README.ja.md)

The static site for [nicolas-webdev.github.io/nikothine](https://nicolas-webdev.github.io/nikothine): landing page, downloads, docs and changelog, in English and Japanese. It is hosted on GitHub Pages.

```sh
pnpm install
pnpm --dir apps/site dev      # http://127.0.0.1:4321/nikothine/, rebuilds on change (PORT to change)
pnpm --dir apps/site check
pnpm --dir apps/site test
pnpm --dir apps/site build    # writes dist/
```

## Configuration

Both variables are optional.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SITE_URL` | `https://nicolas-webdev.github.io/nikothine` | The public address. Its path becomes the base path for every link and file. Use a bare domain, such as `https://example.com`, to serve from the root |
| `SITE_REPO` | `nicolas-webdev/nikothine` | The GitHub repository, as `owner/name`, for source, download, install and deploy links |

When only `SITE_REPO` is set to another repository, `SITE_URL` defaults to that repository's GitHub Pages address.

```sh
SITE_REPO=owner/name SITE_URL=https://owner.github.io/name pnpm --dir apps/site build
```

## Where things come from

| Input | Output |
| --- | --- |
| `docs/<slug>.md` | `/docs/<slug>`, written as `docs/<slug>.html` |
| `CHANGELOG.md` | `/changelog` |
| `assets/screenshots/<name>.png` and `<name>-dark.png` | WebP sizes in `/img/` |
| `assets/brand/`, `assets/social/og.png` | Logo, favicons, `/og.png` |
| `assets/media/trailer-web.mp4`, `trailer-poster.jpg` | `/media/` |
| `docs/ja/<slug>.md`, `CHANGELOG.ja.md` | `/ja/docs/<slug>`, `/ja/changelog` |
| `assets/screenshots/ja/<name>.png` and `<name>-dark.png` | The Japanese pages' screenshots, when present |

## Languages

For a new language, follow the [translation guide](../../docs/localization.md).

English stays at its original addresses. Japanese pages live under `/ja/`. Both are listed in `languages` in `build/config.mjs`, and every page exists in both.

- Page copy is in `build/locales/en.mjs` and `ja.mjs`, which must have the same shape. Strings used by browser scripts are in `src/i18n.js`.
- The language switch opens the same page in the other language and keeps the current heading. Headings are matched by position, so a translated file needs the same heading levels in the same order as the English one. `scripts/check-docs.mjs` checks this.
- In Japanese files, link to headings with the Japanese anchor, such as `sync.md#見出し`. Links from `docs/ja/` to files at the repository root start with `../../`.
- A missing Japanese screenshot falls back to the English one. Add the light and `-dark` files together.
- Japanese license wording is `licenseJa` in `build/config.mjs`.
- GitHub Pages serves one `404.html`. It is in both languages, and a script swaps in the Japanese page for addresses under `/ja/`.
- The trailer and `og.png` are shared by both languages.

`build/config.mjs` holds the addresses, the install command, all license wording and the order of the docs. The version comes from `package.json`. `build/landing.mjs` and `build/tour.mjs` lay out the landing page, with its copy in `build/locales/`. The feature tour renders as four ordinary sections. On larger screens, `src/motion.js` pins the screenshots beside those sections and follows the scroll position. Reduced motion keeps the static layout.

Templates write links from the root, such as `/docs`. `rebase` in `build/html.mjs` adds the base path when a page is written.

The production build fails when a doc, a screenshot or the trailer is missing, or when an internal link or anchor is broken. `dev` and `node build/build.mjs --draft` use placeholders instead.

## Writing docs

Start each file with one `# Title` and a one-paragraph summary. Link with `sync.md#anchor`; anchors follow GitHub's rules. Links to repo files that are not on the site go to GitHub. Images under `../assets/` are optimized, and a `-dark` sibling is used in dark mode. `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` render as callouts. The Vercel deploy badge becomes a button drawn by the site. To add a page, write it in `docs/` and `docs/ja/`, list it in `docGroups` in `build/config.mjs` and in `scripts/check-docs.mjs`, and give it a Japanese label in `docs.labels` in `build/locales/ja.mjs`.

## Deploy

`.github/workflows/pages.yml` builds the site and deploys `apps/site/dist` to GitHub Pages on every push to `main`. Turn it on once under **Settings → Pages → Source → GitHub Actions**. The workflow sets `SITE_REPO` and `SITE_URL` itself, and a repository variable named `SITE_URL` overrides the address. The build reads `docs/`, `assets/` and both changelogs, so check out the whole repository.

GitHub Pages serves `docs/sync.html` at `/docs/sync` and `404.html` for unknown addresses. `.nojekyll` keeps Jekyll from processing the files.

GitHub Pages cannot set response headers. Each page carries its Content Security Policy in a `<meta>` tag instead. The policy allows only same-origin files, so pages must not use inline scripts or `style` attributes. `frame-ancestors` and other header-only protections are not available there.
