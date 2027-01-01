# Releasing nikothine

This page is for maintainers. It covers checking a change, preparing a version, building and signing the downloads, and publishing them on GitHub. How updates look to users is in [updates](updates.md).

A release in short:

```sh
scripts/release.sh 1.1.0          # on a branch: set the version and run the checks
git commit -am "Release 1.1.0"    # then merge that commit into main
git switch main && git pull --ff-only
git tag -a v1.1.0 -m "nikothine 1.1.0"
git push origin v1.1.0
scripts/publish.sh 1.1.0          # or let the Release workflow do it
```

## Check a change

```sh
scripts/check.sh
```

It runs formatting, Clippy and the Rust tests, the checks and tests of the desktop app, the gateway and the website, and `node scripts/check-docs.mjs`. It uses `umask 022` and stops at the first failure. `.github/workflows/ci.yml` runs the same script on a macOS runner on GitHub. A second job runs Clippy and the tests of the core and the command-line tool on Linux.

## Prepare a release

1. Add notes under `## [Unreleased]` in `CHANGELOG.md` and in the matching section of each translation, such as `## [未リリース]` in `CHANGELOG.ja.md`. Commit them together. The English notes appear in the GitHub release with a link to the Japanese notes.
2. Run `scripts/release.sh 1.1.0`.

The script sets the version in `Cargo.toml`, `Cargo.lock`, the `package.json` of `apps/desktop`, `apps/gateway` and `apps/site`, and in `tauri.conf.json` if it has one. It moves the unreleased notes under the new version and runs `scripts/check.sh`. If a check fails, the files go back as they were.

Versions are three numbers, such as `1.1.0`. Suffixes like `-beta` are not supported. A version must be higher than the current one, or equal to it when that version was never tagged.

The script never commits, tags or pushes. Commit the result, get it onto `main`, and tag that commit on `main` after any squash merge.

## What you need to build

- A Mac with Apple silicon, Rust, Node.js, pnpm and the GitHub CLI (`gh auth login`).
- The Rust target for Intel Macs: `rustup target add x86_64-apple-darwin`. Rosetta is not needed.
- The Linux cross toolchain:

```sh
brew install zig
cargo install cargo-zigbuild --locked
rustup target add aarch64-unknown-linux-musl x86_64-unknown-linux-musl
```

`zig` and `cargo-zigbuild` must be on your `PATH`. `scripts/build-linux-helpers.sh --check` reports what is missing.

- The [signing key](#signing-key).

## Package

```sh
scripts/package.sh [--out DIR]
```

`scripts/package.sh` needs a clean working tree. It builds everything with `NIKOTHINE_CHANNEL=release`, so the result updates from signed releases, and writes these files to `DIR` (default `${CARGO_TARGET_DIR:-target}/dist`):

| File | Contents |
| --- | --- |
| `nikothine-macos-arm64.dmg` | Disk image with the app for Apple silicon and a link to `/Applications` |
| `nikothine-macos-arm64.app.tar.gz` | `nikothine.app` for Apple silicon, used by the installer and the updater |
| `nikothine-cli-macos-arm64.tar.gz` | The `nikothine` command for Apple silicon |
| `nikothine-macos-x64.dmg` | Disk image with the app for Intel Macs |
| `nikothine-macos-x64.app.tar.gz` | `nikothine.app` for Intel Macs |
| `nikothine-cli-macos-x64.tar.gz` | The `nikothine` command for Intel Macs |
| `nikothine-cli-linux-arm64.tar.gz` | Static `nikothine` for Linux arm64 |
| `nikothine-cli-linux-x64.tar.gz` | Static `nikothine` for Linux x64 |
| `install.sh` | Copy of `scripts/install.sh` that downloads from the repository of this release |
| `THIRD_PARTY_LICENSES.txt` | License texts of the bundled third-party software |
| `SHA256SUMS` | Checksums of the files above |
| `release.json` | Version, commit, date, notes link, and name, size and SHA-256 of each file |
| `release.json.sig` | ed25519 signature of `release.json`, in base64 |

File names carry no version, so `/releases/latest/download/<file>` always works. Installed copies depend on these names and on the layout of `release.json`. New fields in the manifest are ignored by older copies. Renaming or removing one breaks their updates.

The Intel build is cross-compiled. Packaging checks that every Mac executable is for the right chip and carries the right version, but runs none of them. The installer and the updater start them on the Mac they are for.

Each app bundle also holds `LICENSE`, `THIRD_PARTY_LICENSES.txt` and both Linux helpers in `Contents/Resources`. The bundle must not contain symbolic links, because the updater refuses them.

`scripts/third-party-licenses.mjs` generates that file from [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), the crates linked into the four builds and the runtime dependencies of the desktop app. Packaging stops when it finds no license text for a dependency.

The build remaps local paths and strips symbols. Packaging fails if any binary or built page still contains the home folder or the checkout path. Do not embed `env!("CARGO_MANIFEST_DIR")` or other absolute build paths in shipped code.

## Publish

```sh
scripts/publish.sh 1.1.0 --dry-run
scripts/publish.sh 1.1.0
```

`scripts/publish.sh` checks that you are on a clean `main` at the pushed tag `v1.1.0`, that `Cargo.toml` has that version and that no such release exists. It packages, uploads every file to a draft release with the notes from `CHANGELOG.md`, and then publishes the draft as the latest release.

| Option | Effect |
| --- | --- |
| `--dry-run` | Run the checks and print the notes. Builds and publishes nothing |
| `--assets DIR` | Publish files already made by `scripts/package.sh`, after verifying them |
| `--extra FILE` | Attach another file, such as a video. May be repeated |

Installed copies see the release at their next check.

### Publish with GitHub Actions

`.github/workflows/release.yml` runs the same steps when a `v*` tag is pushed, or by hand for an existing tag. Use either the workflow or `scripts/publish.sh`, not both. Every workflow job is skipped while the repository is private. The workflow builds both Mac versions and both Linux versions in one job, which can take a few hours. The versions and checksums of `zig` and `cargo-zigbuild` are pinned in that file.

The upstream `release` environment accepts only tags. To retry a transient failure, select the release tag as the workflow ref and enter the same tag as the input. If the workflow itself needs a fix, merge the correction and prepare a new patch version. Keep the previous tag in place and carry any unpublished notes forward.

Store the contents of the signing key as the secret `NIKOTHINE_SIGNING_KEY`, preferably in the `release` environment:

```sh
gh secret set NIKOTHINE_SIGNING_KEY --env release < ~/.config/nikothine-release/signing.key
```

## Website

`.github/workflows/pages.yml` builds `apps/site` and deploys `apps/site/dist` to GitHub Pages on every push to `main`. Turn it on once under **Settings → Pages → Source → GitHub Actions**, then run the workflow by hand. Until then a push skips the deployment with a warning.

The address is `https://<owner>.github.io/<repository>`, or the custom domain set in the Pages settings. The repository variable `SITE_URL` overrides it. The build receives it as `SITE_URL`, with `SITE_REPO` set to `owner/name`.

## Release from a fork

A fork can publish its own signed releases. Copies installed from them update from the fork.

1. In `Cargo.toml`, under `[workspace.package]`, set `repository` to `https://github.com/<owner>/<name>` and `homepage` to your website, such as `https://<owner>.github.io/<name>`.
2. Create your own key and replace the key in `crates/core/release-key.pub` with its public half:

   ```sh
   key=$(cargo run -q -p nikothine-core --example release -- keygen) && echo "$key" > crates/core/release-key.pub
   ```

3. For GitHub Actions, enable workflows in the fork, create an environment named `release` and store the private key there:

   ```sh
   gh api -X PUT repos/<owner>/<name>/environments/release
   gh secret set NIKOTHINE_SIGNING_KEY --env release < ~/.config/nikothine-release/signing.key
   ```

4. Commit to `main`, then prepare and tag a version that is higher than the last one you took over. See [Prepare a release](#prepare-a-release).

Packaging, publishing, the updater and the packaged `install.sh` take their addresses from `Cargo.toml`. In GitHub Actions they use `GITHUB_REPOSITORY` instead, so a release always points at the repository that built it. Without a change to `Cargo.toml`, the website address is then the default GitHub Pages one. Locally, `scripts/publish.sh` refuses to run when `origin` is another GitHub repository than the one in `Cargo.toml`.

CI needs no secrets. A fork that has no `NIKOTHINE_SIGNING_KEY` and still names the original repository skips releases with a notice. Apple signing stays optional.

A few links in the app are written in the source and still point at the original project: the About links in `apps/desktop/src-tauri/src/about.rs`, the gateway links in `crates/core/src/gateway/mod.rs`, `crates/core/src/repair/gateway.rs`, `apps/desktop/src/gateway.ts` and `apps/gateway/src/`, and the addresses in `apps/desktop/package.json` and `tauri.conf.json`. Search for `nicolas-webdev` to find them and the tests that expect them. The website replaces these links in the docs by itself.

Builds from source need none of this. They follow `main` of the repository they were cloned from.

## Signing key

Updates are trusted because of one ed25519 key. The private key lives in `~/.config/nikothine-release/signing.key` (file mode 0600, folder 0700). Keep an offline backup. Never commit or print it. The public keys are in `crates/core/release-key.pub`, one per line, and are compiled into every build.

`NIKOTHINE_SIGNING_KEY` overrides the default location with another path or with the key itself. Packaging refuses a key that is not listed in `release-key.pub`.

```sh
alias nk-release='cargo run -q -p nikothine-core --example release --'
nk-release keygen [FILE]   # create a key and print its public half; never overwrites
nk-release public          # print the public key of the current key
nk-release verify DIR      # check a packaged release
```

### Rotate the key

1. Create the new key beside the old one: `nk-release keygen ~/.config/nikothine-release/next.signing.key`.
2. Add its public key to `release-key.pub` and publish a release signed with the **old** key.
3. Once most users run that release, swap the files, update the GitHub secret and sign with the new key.
4. Remove the old public key in a later release.

Users who skipped the release from step 2 cannot verify later ones and must run the installer again. If the private key is lost or leaked, replace it, publish a release, and ask users to reinstall with `install.sh`.

## Apple signing and notarization

Without Apple credentials the app is signed ad hoc. To sign with a Developer ID, set these before packaging:

| Variable | Value |
| --- | --- |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Name (TEAMID)` |
| `APPLE_KEYCHAIN` | Optional keychain holding that identity |
| `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH` | App Store Connect API key for notarization |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Alternative to the API key |

In GitHub Actions, set the secrets `APPLE_CERTIFICATE` (a base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, and optionally `APPLE_SIGNING_IDENTITY`, plus `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_CONTENT` (the text of the `.p8` file). Once releases are notarized, update the first-launch notes in [getting started](getting-started.md#first-launch-from-a-manual-download).

## Test the installer and updater

`scripts/install.sh` reads `NIKOTHINE_BASE_URL`, `NIKOTHINE_BIN_DIR` and `NIKOTHINE_APP_DIR`. The base URL stands in for the repository and may be `file://` or `http://127.0.0.1:<port>`:

```sh
t=$(mktemp -d)
mkdir -p "$t/releases/latest"
cp -R target/dist "$t/releases/latest/download"
NIKOTHINE_BASE_URL="file://$t" NIKOTHINE_BIN_DIR="$t/bin" NIKOTHINE_APP_DIR="$t/Applications" sh scripts/install.sh
```

`cargo test signed_update` covers the updater. To install a packaged release into a scratch folder through the real updater:

```sh
NIKOTHINE_LIVE_RELEASE="$PWD/target/dist" NIKOTHINE_LIVE_ROOT="$(mktemp -d)" \
  cargo test -p nikothine-core live_signed_update -- --ignored --nocapture
```

## Withdraw a bad release

Publish a fixed release with a higher version. Users can roll back meanwhile. Deleting a release or marking an older one as latest does not move anyone back, because the updater refuses downgrades. For source builds, revert the commit on `main`.

## Live checks

`scripts/check.sh` stays offline. Before a release, also run the scripts in `scripts/live/` against real SSH hosts, GitHub and agents. They need `python3`, work only in temporary homes, remove them afterwards and exit nonzero on the first failure. Each run replaces its log in `.ui-shots/release/live/`, or in `NIKOTHINE_LIVE_LOGS`.

```bash
cargo build
scripts/build-linux-helpers.sh aarch64
cli=target/debug/nikothine
scripts/live/ssh.py --old $cli linux-host target/aarch64-unknown-linux-musl/release/nikothine
scripts/live/ssh.py $cli other-mac $cli
scripts/live/github.sh $cli
scripts/live/agents.py $cli
```

- `ssh.py <mac cli> <host> <remote cli path>` speaks the `nikothine machine` protocol over SSH. The third argument is a build on this Mac for the other machine, which is copied there. Write `remote:/path` to copy one that is already on that machine. It covers scan, inventory, transfers both ways, stale previews, MCP switches, setups, profiles and Undo. `--old` also runs the nikothine installed on that host, without changing it, and checks that every request the app would send to an older helper is answered. `--old-path PATH` names another older helper there. When you gate a new request in `apps/desktop/src-tauri/src/ssh.rs`, update `GATES` in this script.
- `github.sh [cli]` syncs two homes through the signed-in `gh`: connect, upload, download, conflicts, Undo and restoring a version. A guard in front of `gh` redirects `nikothine-settings` to a new private `nikothine-livetest-<random>` repository and refuses every other repository. The repository is deleted afterwards if `gh` has the `delete_repo` scope. Otherwise it is archived and its name is printed. New GitHub requests in `crates/core/src/cloud/github.rs` must be allowed in `scripts/live/gh_guard.py`.
- `agents.py [cli]` turns skills off and applies a profile for the installed Codex and Grok Build. After each change and each Undo, `nikothine verify` and the agents' own lists (`skills/list` of `codex app-server` and `grok inspect --json`) must agree. No sign-in is needed.

## Updates from source

Builds made without `NIKOTHINE_CHANNEL=release` follow `main`. `nikothine update` and **Update to latest** fetch `main` into `~/Library/Caches/nikothine/source`, build the reviewed commit and install the app, the command and any Linux helpers on that Mac. Every commit on `main` reaches those users, so keep `main` releasable. The log is `~/Library/Logs/nikothine/update.log`.

Copies built before the public launch come from an older history. They move over once with `nikothine update --force`. That move runs in the old updater, so keep what it relies on: the crate name `nikothine-cli`, the path `target/release/bundle/macos/nikothine.app`, the `nikothine-build:` and `nikothine-source:` records, `SOURCE_DATE_EPOCH`, the `nikothine/1` handshake and a version of at least 1.0.0.

`~/Library/Application Support/nikothine/update.json` can set `"channel"` (`"release"` or `"source"`), `"repository"` and `"branch"`.

### Linux helpers for source builds

```sh
scripts/build-linux-helpers.sh                    # build both
scripts/build-linux-helpers.sh --install aarch64  # build one and install it
```

Builds go to `${CARGO_TARGET_DIR:-target}/<arch>-unknown-linux-musl/release/nikothine`. Installed helpers live in `~/Library/Application Support/nikothine/helpers/linux-<arch>/nikothine`. If the cross toolchain is missing or a helper build fails, the app and command still update. Fix the cause and run `nikothine update` again to build only the helpers.

### Local builds

**Local builds and other machines** offers a release build from the checkout nikothine was built in only when it has no uncommitted changes, comes from another commit and is newer than the installed one. To offer another build, point at it:

| Variable | Points at |
| --- | --- |
| `NIKOTHINE_APP` | a `nikothine.app` bundle |
| `NIKOTHINE_CLI` | a `nikothine` executable |
| `NIKOTHINE_HELPERS` | a folder holding `linux-<arch>/nikothine` |

Known downgrades are still refused. Use rollback for those.

To update another Mac that has the other chip from a source build, cross-compile the app in a clean checkout. The updater finds it in `target/<arch>-apple-darwin/release/bundle/macos/nikothine.app`:

```sh
rustup target add x86_64-apple-darwin
pnpm --dir apps/desktop tauri build --bundles app --target x86_64-apple-darwin
```
