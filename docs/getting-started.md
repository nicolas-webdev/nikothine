# Getting started

Install nikothine, open it for the first time and take a first look at what your coding agents load. Scanning only reads your files, so you can look around before you change anything.

## What you need

| Platform | What you get |
| --- | --- |
| macOS 13 or later on Apple silicon or Intel | Desktop app and command-line tool |
| Linux on arm64 or x64 | Command-line tool, which also acts as the helper for a Mac connecting over SSH |

There is no build for Windows. You need at least one [supported agent](guide.md#supported-agents). No account is required.

## Install

Run this in Terminal:

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh
```

On a Mac this picks the build for your chip, puts the app in `/Applications` (or `~/Applications` when `/Applications` is not writable) and the `nikothine` command in `~/.local/bin`. On Linux it installs only the command. Every download is checked against its SHA-256 checksum. You can [read the script](https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh) first.

To pass an option, add `-s --` after `sh`:

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --cli-only
```

| Option | Effect |
| --- | --- |
| `--cli-only` | Install only the command-line tool |
| `--version X.Y.Z` | Install a specific version, such as `1.0.0` |
| `--uninstall` | Remove nikothine. Add `--cli-only` to remove only the command |

To install elsewhere, set `NIKOTHINE_BIN_DIR` or `NIKOTHINE_APP_DIR` to an absolute path in front of `sh`. On a Mac, `nikothine update` manages the command only in `~/.local/bin` or `~/.cargo/bin`. To update a copy in another folder, run the installer again with the same `NIKOTHINE_BIN_DIR`. The app updates itself only from an `Applications` folder. On Linux, the command updates itself wherever it is installed.

If your shell cannot find `nikothine` afterwards, add `~/.local/bin` to your `PATH`.

### Download manually

Every file is also on the [releases page](https://github.com/nicolas-webdev/nikothine/releases/latest). To see which Mac you have, open **Apple menu → About This Mac**.

| File | Contents |
| --- | --- |
| [nikothine-macos-arm64.dmg](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.dmg) | Mac app for Apple silicon as a disk image |
| [nikothine-macos-arm64.app.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.app.tar.gz) | Mac app for Apple silicon as an archive |
| [nikothine-cli-macos-arm64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-macos-arm64.tar.gz) | Command-line tool for Apple silicon |
| [nikothine-macos-x64.dmg](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.dmg) | Mac app for Intel as a disk image |
| [nikothine-macos-x64.app.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.app.tar.gz) | Mac app for Intel as an archive |
| [nikothine-cli-macos-x64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-macos-x64.tar.gz) | Command-line tool for Intel |
| [nikothine-cli-linux-arm64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-linux-arm64.tar.gz) | Command-line tool for Linux arm64 |
| [nikothine-cli-linux-x64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-linux-x64.tar.gz) | Command-line tool for Linux x64 |

To check a download, save [SHA256SUMS](https://github.com/nicolas-webdev/nikothine/releases/latest/download/SHA256SUMS) in the same folder and run `shasum -a 256 -c SHA256SUMS --ignore-missing`.

### First launch from a manual download

The Mac build is not notarized by Apple, so macOS blocks an app downloaded in a browser the first time you open it.

1. Open the disk image and drag nikothine to **Applications**.
2. Open nikothine and dismiss the warning.
3. Open **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**.
4. Confirm with your password or Touch ID.

You do this once. Installing with `install.sh` avoids this step, and later updates from within the app do not repeat it.

## Open the app

![The Home screen of nikothine](../assets/screenshots/home.png)

On first launch nikothine scans your Mac and lists the agents it found. Choose where to start and select **Continue**, or choose **Skip** to go to Home.

The app follows your macOS language by default. You can choose English or 日本語 on the first screen or in **Settings → Appearance → Display language**. The window reloads when the language changes.

Home tells you how things stand. Its main button leads to the next useful step: open problems, waiting GitHub changes, or differences you had set aside that changed since. Below are up to three problems, a card for each agent and shortcuts for common tasks.

## Things to try first

1. **Look at one agent.** Click its card on Home to see what it loads and from which folders.
2. **Fix a problem.** Open **Activity → Problems**, pick one and read the preview before you apply it. See [repair](repair.md).
3. **Add a skill.** Choose **Add a skill** on Home. See [skills](skills.md#find-and-install-a-skill).
4. **Save your current setup.** Choose **Save current as Profile**. Saving changes nothing in your agents. See [profiles](profiles.md).
5. **Connect another machine.** See [machines](machines.md).

## Start from the terminal

```sh
nikothine scan              # agents, skills and what each agent loads
nikothine show <skill>      # one skill in every agent
nikothine fix               # problems with a known repair
nikothine --help
```

Most commands that change files only show a preview until you add `--apply`. The [command-line reference](cli.md) lists them all.

## Build from source

You need Rust, Node.js and pnpm.

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
pnpm install
pnpm --dir apps/desktop tauri build        # the app, in target/release/bundle/macos
cargo install --locked --path crates/cli   # the command, in ~/.cargo/bin
```

## Update and uninstall

Downloaded builds update from signed GitHub releases. Builds from source follow the `main` branch. See [updates](updates.md).

To remove nikothine:

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --uninstall
```

Uninstalling keeps your agents' files and nikothine's data in `~/Library/Application Support/nikothine`, or `~/.local/share/nikothine` on Linux. [Privacy](privacy.md#what-stays-on-your-machine) explains how to remove that data. If you connected a gateway, [disconnect it](gateway.md#disconnect) first so that its entries are removed from your agents.

Next, read the [guide](guide.md) for a tour of the app.
