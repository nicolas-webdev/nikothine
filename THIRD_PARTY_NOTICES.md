# Third-party notices

nikothine includes artwork and software made by others. Their own licenses apply to those parts.

## Trademarks

Product names, logos and brands shown in nikothine belong to their respective owners. They are used only to identify the agent, app or service they refer to. Their use does not imply endorsement, and a matching logo does not verify a server.

## Bundled artwork

All artwork is bundled in `apps/desktop/src/logos/` and loaded locally.

| Artwork | Source | License |
| --- | --- | --- |
| Antigravity, Claude Code, Codex, Grok, OpenCode, Anthropic, Cloudflare, Figma, GitHub, Hugging Face, Microsoft, Notion, OpenAI, Vercel | [Lobe Icons](https://github.com/lobehub/lobe-icons) by LobeHub | MIT |
| Atlassian, Chrome, Docker, GitLab, Gmail, Google Drive, Jira, Linear, Node.js, Playwright, Sentry, Slack, Supabase, Zapier | [SVG Logos](https://github.com/gilbarbara/logos) by Gil Barbara, via [Iconify](https://icon-sets.iconify.design/logos/) | CC0 1.0 |
| Superpowers | [obra/superpowers](https://github.com/obra/superpowers) by Jesse Vincent | MIT |
| Context7 | [upstash/context7](https://github.com/upstash/context7) by Upstash | MIT |

Services and apps without openly licensed artwork, such as T3 Code, Orca, DeepWiki and Stripe, are shown with a neutral tile.

The wordmark in `assets/brand/` is drawn from outlines of [Inter](https://github.com/rsms/inter), Copyright The Inter Project Authors, licensed under the [SIL Open Font License 1.1](https://openfontlicense.org). No font files are bundled.

### MIT License for artwork

Copyright (c) 2023 LobeHub<br>
Copyright (c) 2021 Upstash, Inc.<br>
Copyright (c) 2025 Jesse Vincent

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Documentation

[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) is adapted from the [Contributor Covenant](https://www.contributor-covenant.org), version 2.1, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Software dependencies

This is a summary. The exact packages and versions are recorded in [Cargo.lock](Cargo.lock) and [pnpm-lock.yaml](pnpm-lock.yaml), and each package carries its full license text. To list them yourself:

```sh
cargo metadata --format-version 1
pnpm -r licenses list
```

Where a package offers a choice of licenses, nikothine uses it under a permissive one such as MIT or Apache-2.0.

### Rust

507 crates across all platforms, including build and test dependencies. Main dependencies include Tauri, clap, serde, Tokio, rusqlite, ureq and rustls.

| License | Packages |
| --- | ---: |
| MIT OR Apache-2.0 | 291 |
| MIT | 125 |
| MIT OR Apache-2.0 OR Zlib | 22 |
| Unicode-3.0 | 18 |
| MIT OR Unlicense | 7 |
| BSD-3-Clause | 5 |
| ISC | 5 |
| MIT OR Apache-2.0 OR Apache-2.0 WITH LLVM-exception | 5 |
| MPL-2.0 | 5 |
| Apache-2.0 | 3 |
| MIT OR Apache-2.0 OR BSD-3-Clause | 2 |
| MIT OR Apache-2.0 OR LGPL-2.1-or-later | 2 |
| Zlib | 2 |
| (MIT OR Apache-2.0) AND Unicode-3.0 | 1 |
| Apache-2.0 AND ISC | 1 |
| Apache-2.0 AND MIT | 1 |
| Apache-2.0 OR BSL-1.0 | 1 |
| Apache-2.0 OR CC0-1.0 OR MIT-0 | 1 |
| Apache-2.0 WITH LLVM-exception | 1 |
| BSD-3-Clause AND BSD-2-Clause | 1 |
| BSD-3-Clause AND MIT | 1 |
| CC0-1.0 | 1 |
| CDLA-Permissive-2.0 | 1 |
| ISC AND (Apache-2.0 OR ISC) | 1 |
| ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0) | 1 |
| MIT OR Apache-2.0 OR 0BSD | 1 |
| MIT OR Apache-2.0 OR ISC | 1 |
| MIT OR BSD-3-Clause | 1 |

Bundled native code: SQLite (public domain), Zstandard (BSD) and AWS-LC (Apache-2.0 and ISC, among others).

The following crates, pulled in by Tauri, are under the Mozilla Public License 2.0. They are used unmodified and their source is available here:

| Crate | Version | Source |
| --- | --- | --- |
| [cssparser](https://crates.io/crates/cssparser) | 0.38.0 | https://github.com/servo/rust-cssparser |
| [cssparser-macros](https://crates.io/crates/cssparser-macros) | 0.7.1 | https://github.com/servo/rust-cssparser |
| [dtoa-short](https://crates.io/crates/dtoa-short) | 0.3.5 | https://github.com/upsuper/dtoa-short |
| [option-ext](https://crates.io/crates/option-ext) | 0.2.0 | https://github.com/soc/option-ext |
| [selectors](https://crates.io/crates/selectors) | 0.41.0 | https://github.com/servo/stylo |

### JavaScript

Runtime dependencies of the desktop app and the gateway (31 packages), including React, the Tauri API, `@vercel/blob` and `@vercel/connect`:

| License | Packages |
| --- | ---: |
| MIT | 20 |
| Apache-2.0 | 7 |
| ISC | 3 |
| MIT OR Apache-2.0 | 1 |

All installed packages, including build and test tools (191 packages):

| License | Packages |
| --- | ---: |
| MIT | 153 |
| Apache-2.0 | 16 |
| ISC | 10 |
| BSD-3-Clause | 3 |
| MIT OR Apache-2.0 | 3 |
| BSD-2-Clause | 2 |
| MPL-2.0 | 2 |
| BlueOak-1.0.0 | 1 |
| LGPL-3.0-or-later | 1 |

lightningcss (MPL-2.0) and libvips, used by sharp (LGPL-3.0-or-later), are build tools only and are not included in distributed builds.

Each release includes the full license texts of the software in its binaries as `THIRD_PARTY_LICENSES.txt`.
