# nikothine website

The static site for [nicolas-webdev.github.io/nikothine](https://nicolas-webdev.github.io/nikothine): landing page, downloads, docs and changelog. It is hosted on GitHub Pages.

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

`build/config.mjs` holds the addresses, the install command, all license wording and the order of the docs. The version comes from `package.json`. Copy for the landing page is in `build/landing.mjs` and `build/tour.mjs`. The feature tour renders as four ordinary sections. On larger screens, `src/motion.js` pins the screenshots beside those sections and follows the scroll position. Reduced motion keeps the static layout.

Templates write links from the root, such as `/docs`. `rebase` in `build/html.mjs` adds the base path when a page is written.

The production build fails when a doc, a screenshot or the trailer is missing, or when an internal link or anchor is broken. `dev` and `node build/build.mjs --draft` use placeholders instead.

## Writing docs

Start each file with one `# Title` and a one-paragraph summary. Link with `sync.md#anchor`; anchors follow GitHub's rules. Links to repo files that are not on the site go to GitHub. Images under `../assets/` are optimized, and a `-dark` sibling is used in dark mode. `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` render as callouts. The Vercel deploy badge becomes a button drawn by the site. To add a page, list it in `docGroups` in `build/config.mjs` and in `scripts/check-docs.mjs`.

## Deploy

`.github/workflows/pages.yml` builds the site and deploys `apps/site/dist` to GitHub Pages on every push to `main`. Turn it on once under **Settings → Pages → Source → GitHub Actions**. The workflow sets `SITE_REPO` and `SITE_URL` itself, and a repository variable named `SITE_URL` overrides the address. The build reads `docs/`, `assets/` and `CHANGELOG.md`, so check out the whole repository.

GitHub Pages serves `docs/sync.html` at `/docs/sync` and `404.html` for unknown addresses. `.nojekyll` keeps Jekyll from processing the files.

GitHub Pages cannot set response headers. Each page carries its Content Security Policy in a `<meta>` tag instead. The policy allows only same-origin files, so pages must not use inline scripts or `style` attributes. `frame-ancestors` and other header-only protections are not available there.
