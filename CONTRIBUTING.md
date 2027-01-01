# Contributing to nikothine

English · [日本語](CONTRIBUTING.ja.md)

Thanks for helping. Bug reports, documentation fixes and code are all welcome. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Report a bug or suggest an idea

[Open an issue](https://github.com/nicolas-webdev/nikothine/issues/new/choose) and pick the matching form. Search existing issues first. Remove private paths, host names and secrets from logs and screenshots.

Report security problems privately. See [SECURITY.md](SECURITY.md).

## Before you start

For anything larger than a small fix, open an issue first and describe what you want to change. That saves you from building something that will not be merged.

## Set up

You need a current stable Rust toolchain, Node.js and pnpm. The desktop app builds on macOS. The command-line tool also builds on Linux.

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
pnpm install
cargo build
```

| Task | Command |
| --- | --- |
| Run the CLI | `cargo run -- scan` |
| Run the desktop app | `pnpm --dir apps/desktop tauri dev` |
| Run the gateway locally | `pnpm --dir apps/gateway dev` |
| Run the website locally | `pnpm --dir apps/site dev` |

The app and CLI act on your real home folder. Try changes that write files in a throwaway home, for example `HOME=$(mktemp -d) target/debug/nikothine scan`.

## Find your way around

- [Architecture](docs/architecture.md) explains the layout, the safety rules and the sources behind each agent's behavior.
- [Design](docs/design.md) covers the interface.
- [App data](docs/app-data.md) describes what the desktop app stores.
- [AGENTS.md](AGENTS.md) lists the rules for coding agents working in this repository.

## Rules for changes

- Scanning stays read-only.
- Every edit to an agent's files goes through `crates/core/src/repair/`, has a preview and can be undone.
- Keep secrets and file contents out of logs, the database and error messages.
- No telemetry. A new network request needs a clear user action and an entry in [privacy](docs/privacy.md).
- When you change a Rust type used by the app, run `UPDATE_TYPES=1 cargo test -p nikothine-desktop`.
- Register a new Tauri command in `src-tauri/src/main.rs`, `src-tauri/build.rs` and `src-tauri/capabilities/main.json`.
- If you change how an agent is read, cite its documentation or the version you tested, and update [the sources](docs/architecture.md#agent-rules-and-sources).

## Check your work

```sh
scripts/check.sh
```

This runs formatting, lints, tests and the docs check. While iterating, run the part you need:

```sh
cargo fmt --all
cargo test -p nikothine-core
pnpm --dir apps/desktop check && pnpm --dir apps/desktop test
pnpm --dir apps/gateway test
node scripts/check-docs.mjs
```

Add a test for each bug fix and new behavior. To try the interface against a disposable home, use the harness described in `.cursor/skills/verify-nikothine/SKILL.md`.

## Documentation

User docs live in `docs/` and are published on the website. Each page starts with one `# Title` and a one-paragraph summary. Link between pages with relative paths such as `sync.md#library`. Write plainly, keep the name lowercase and avoid em dashes.

## Translations

New translations and improvements to existing ones are welcome. The [localization guide](docs/localization.md) explains how to submit a translation.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request to one topic.
3. Update the docs and add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
4. Fill in the template and include screenshots for interface changes.

Maintainers can find the release process in [releasing](docs/releasing.md).

## License of contributions

nikothine is licensed under the [MIT license](LICENSE). Contributions follow inbound = outbound: by submitting a contribution, you agree to license it under the same MIT license, and you confirm that you have the right to do so. There is no separate contributor agreement.

## Forks

You are welcome to fork nikothine under the MIT license. Keep the copyright and license notice.

- Builds from source follow your fork without any setup.
- To publish your own signed releases, see [release from a fork](docs/releasing.md#release-from-a-fork).
- To host the website, turn on GitHub Pages with **GitHub Actions** as the source. The build takes `SITE_REPO` and `SITE_URL` from your repository. See the [website notes](apps/site/README.md).
- CI needs no secrets. Workflows run only in public repositories.
