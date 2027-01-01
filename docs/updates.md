# Updates

Downloaded copies of nikothine update from signed GitHub releases. The app tells you when a new version is out, installs it only when you ask, and keeps the previous version so you can go back.

## Update in the app

The app checks for a new version when it starts and every four hours while it is open. When there is one, **Update to 1.2.0** (with the new number) appears in the sidebar.

1. Choose that notice, or open **Settings → App updates** and choose **Check for updates**.
2. Read the **Release notes** if you like, then review what will change.
3. Choose **Update now**.

nikothine downloads the release, verifies it, installs it and reopens. You can keep working while it downloads. Your agents' files and settings are not changed.

The app must be in `/Applications` or `~/Applications` to update itself. Updates installed this way do not need the **Open Anyway** step that a browser download needs. See [first launch](getting-started.md#first-launch-from-a-manual-download).

### What gets updated

- The app and the `nikothine` command in `~/.local/bin` (or `~/.cargo/bin`) update together.
- Each Mac gets the build for its chip, Apple silicon or Intel. An Intel build running under Rosetta on Apple silicon moves to the Apple silicon build with its next update.
- If you installed only the app from the disk image, the first update also adds the command at `~/.local/bin/nikothine`. The review shows this before you confirm.
- If you installed only the command with `--cli-only`, updating leaves the app out.
- On a Mac, a command installed in any other folder cannot update or roll back itself. Run the installer again with the same `NIKOTHINE_BIN_DIR` to update it.
- Linux helpers stored on this Mac update too.

## Update from the terminal

```sh
nikothine update --check     # show whether a new version exists
nikothine update             # download, verify and install it
nikothine update --restart   # also quit and reopen the app if it is open
```

`nikothine update` installs right away. Add `--json` for output you can parse. See the [command reference](cli.md#nikothine-update).

### On Linux

`nikothine update` replaces the command you ran, in place, and keeps a backup beside it. If you cannot write to that folder, run the update as the user who installed it, or install your own copy with the [installer](getting-started.md#install).

## How updates are verified

Each release has a manifest, `release.json`, that lists the version and the size and SHA-256 checksum of every file. The manifest is signed with an ed25519 key, and nikothine carries the matching public key.

Before it replaces anything, nikothine:

1. Checks the signature of the manifest.
2. Refuses any version older than the one installed.
3. Downloads the files over HTTPS and checks their size and checksum.
4. Unpacks them into a private folder and refuses unexpected contents.
5. Confirms that the programs carry the announced version and start correctly.

If any step fails, nothing is installed. You need no Git, Rust or Node.js. [Privacy](privacy.md#update-checks) describes the requests involved.

## Roll back

Each update moves the replaced version to a `.nikothine-backups` folder beside it. To go back, choose **Roll back…** in **Settings → App updates**, or run:

```sh
nikothine update --rollback --check   # only show what would change
nikothine update --rollback           # ask, then swap
nikothine update --rollback --yes     # swap without asking
```

Rolling back needs no connection. It swaps only the parts the last update replaced, and rolling back again returns to the newer version.

nikothine does not remind you again about a version you rolled back from. The next release is offered as usual. To install the skipped one anyway, choose **Install again…** or run `nikothine update --force`.

To install a specific older version, use the installer:

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --version 1.0.0
```

## Other machines and Linux helpers

Updating this Mac does not update other machines. Update them in **Sync → Manage machines**, with **Update all instances** in Settings, or with `nikothine update <host>`. See [machines](machines.md#install-or-update-nikothine-on-a-machine).

A Mac with the same kind of chip receives a copy of the app on this Mac. For a Mac with the other chip, Apple silicon or Intel:

- **Downloaded builds** fetch the matching app from the same signed release after you confirm, or when you run `nikothine update <host>`. It is kept in `~/Library/Caches/nikothine/other-macs`.
- **Builds from source** have no app for the other chip. Run the [installer](getting-started.md#install) on that Mac, or cross-compile one as described in [releasing](releasing.md#local-builds).

A Linux machine needs a small helper, which is the Linux build of the `nikothine` command.

- **With the app:** the downloaded app includes helpers for Linux arm64 and x64. Add the machine in **Sync → Manage machines**, choose **Check**, then **Review installation**.
- **With only the command:** run `nikothine update <host>` on your Mac. It downloads the matching helper from the signed release of your version and keeps it in `~/Library/Application Support/nikothine/helpers`.
- **On the machine itself:** run the installer there.

## Builds from source

If you [built nikothine yourself](getting-started.md#build-from-source), updates follow the latest commit on `main` of the repository you cloned. **Update to latest** or `nikothine update` fetches that commit into `~/Library/Caches/nikothine/source`, builds it on your Mac and installs it. This needs Git, Rust, Node.js and pnpm, and works only on a Mac. Rollback works the same way.

Linux helpers you built and installed with `scripts/build-linux-helpers.sh --install` are rebuilt with each update when the cross toolchain is present. See [releasing](releasing.md#linux-helpers-for-source-builds).

### When the history of the repository changed

If your build comes from a commit that is no longer part of `main`, for example because the repository started over with a new history, `nikothine update` stops and asks for confirmation. Run `nikothine update --force` to move to the new history. Later updates work as usual. The new history must carry the same or a higher version number.

### Switch channels

Create `~/Library/Application Support/nikothine/update.json`:

```json
{ "channel": "release" }
```

`"release"` follows signed releases and `"source"` follows `main`. Remove the file to use the default of your build. The file must be writable only by you. Source builds also accept `"repository"` and `"branch"` there. On Linux the file is `~/.local/share/nikothine/update.json`.

## When an update fails

The log of the last update is `~/Library/Logs/nikothine/update.log`, or `~/.local/state/nikothine/update.log` on Linux.

| Message | What to do |
| --- | --- |
| Could not download from github.com | Check your connection or proxy and try again. |
| Move nikothine to the Applications folder | Quit the app, drag it to Applications and open it from there. |
| … is outside ~/.local/bin and ~/.cargo/bin | Run the installer again with the same `NIKOTHINE_BIN_DIR`, or move the command to `~/.local/bin`. |
| You cannot write to /Applications | Download the new version from the [releases page](https://github.com/nicolas-webdev/nikothine/releases/latest), or reinstall into `~/Applications`. |
| The signature of the release is not valid, or a file does not match | Try again in a few minutes. If it continues, do not work around it. Report it as described in the [security policy](../SECURITY.md). |
| This release needs a newer updater | Run the installer again. |
| Another nikothine update is already running | Wait for the other update to finish. |

More help is in [troubleshooting](troubleshooting.md).
