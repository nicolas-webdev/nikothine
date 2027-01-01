# Updates

nikothine can update itself on This Mac to the latest commit of `main` by building it from source. Separately, Updates compares the installed app, CLI and Linux helpers, and nikothine on managed machines, with the newest build found on This Mac. Settings and Manage machines share that review. Each replaced build is kept as a backup.

## Sub-features

- `updates-latest` checks the source repository at launch, every four hours and on request, and offers **Update available** in the sidebar.
- `updates-self` builds the reviewed commit on This Mac, verifies it, installs the app, CLI and installed Linux helpers, and reopens the app.
- `updates-guard` asks for extra confirmation before replacing a build with uncommitted changes or from a commit not on `main`, and never downgrades.
- `updates-self-cli` does the same from the terminal with `nikothine update`, and `--restart` reopens the app.
- `updates-identity` shows version, commit, build date and a short build checksum.
- `updates-check` reads This Mac and every managed machine and sums up the result in one badge.
- `updates-review` previews each destination with its old and new build, direction and path before anything changes.
- `updates-direction` blocks a known downgrade and warns when versions cannot be compared.
- `updates-install` updates managed machines first, then the local CLI, helpers and app, and verifies the result.
- `updates-rollback` restores a managed machine's previous build, or swaps This Mac's app, CLI and helpers with their backups.
- `updates-cli` copies This Mac's build to SSH hosts from the terminal.

## How to get to it (user POV)

- Choose **Update available** above **Settings** in the sidebar when it shows.
- Choose **Settings**; **App updates** is the first section. Or open `#/settings/updates`.
- Choose **Sync → Manage machines**, or open `#/machines`. See [Machines](./machines.md).
- Choose **Check for updates…** or **Update available…** in the app menu or the [menu bar](./menu-bar.md).
- Run `nikothine --version`, `nikothine update --check`, `nikothine update` or `nikothine update <host>`.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser` and `v open '#/settings'`.
- Everything beyond the CLI version and the browser notices needs the native app. Per-machine steps also need a disposable SSH host added in Manage machines.
- Confirm an update only on installations you mean to replace. `v launch-native` keeps the target inside the fixture. An app started from outside an `Applications` folder targets `/Applications/nikothine.app`.
- The verification build is named `nikothine Verify.app`, so it refuses to update itself. The steps for updating from source need a bundle named `nikothine.app` in a disposable account.

- **CLI identity.** `v cli -- --version` prints `nikothine-cli <version>+git.<commit>.built.<date>.<seconds>`.
- **Browser fallback.** Settings says `Updates are checked and installed by the Mac app.` `v go '#/machines'` says `Checking and installing needs the Mac app.` and `Builds for the other machines come from this Mac.`
- **Refused in the verification build.** (native app) In Settings, **nikothine on this Mac** says `Could not check for updates.` and `This copy of nikothine cannot update itself.` **Update to latest** is disabled.
- **Check for the latest commit.** (native app) **nikothine on this Mac** shows the installed build and `This is the latest commit on main.`, `Commit <commit> is available on main.` or `This build is newer than main (<commit>). nikothine never downgrades.` **Check for updates** asks again. With an update, **Update available** appears in the sidebar.
- **Update from source.** (native app) **Update to latest** or the sidebar notice opens `Update nikothine?` with **Installed**, **New** and **From**. **Update now** shows seven steps from `Fetching the source…` to `Installing…`. Closing the dialog keeps it running, and **Updating…** in the sidebar reopens it. It ends with `Updated. Reopening nikothine in the new version…`. A failure shows the reason, `Log: ~/Library/Logs/nikothine/update.log` and **Update failed** in the sidebar.
- **Guarded update.** (native app) For a build with uncommitted changes or from a commit outside `main`, the dialog explains why, such as `The installed app was built with uncommitted changes.` **Replace and update** stays disabled until **Replace this build anyway** is ticked.
- **Update from the terminal.** `nikothine update --check` prints `Installed: <version>` and `nikothine is up to date with main (<commit>).` or `Update available: main is at <commit>.` `nikothine update` prints each step and `Updated to <version>.` with the paths, plus `nikothine is open. Quit and reopen it to use the new version.` when needed, or `Restarted nikothine in the new version.` with `--restart`. A guarded build stops with ``Nothing was changed. Run `nikothine update --force` to replace it.`` `--json` gives the same as data. `v cli -- update` is refused by the helper.
- **Check local builds.** (native app) Below that, **Local builds and other machines** shows `Checking This Mac…`, then lines like `App · 0.2.0 · commit <commit> · built <date> UTC · <checksum>` and the same for `CLI`. The badge is `Update available`, `Up to date` or `Check failed`. **Check again** reads again. **Update all instances** stays visible and is disabled when `No eligible changes found.`
- **Review.** (native app) **Update all instances** opens `Review changes` with `Nothing changes until you confirm.` Rows name `This Mac app`, `This Mac CLI`, `Linux aarch64 helper`, `Linux x86_64 helper` or `Update on <host>`, each with a direction such as `Newer build` or `Upgrade`. **Cancel** changes nothing.
- **Direction.** (native app) A `Downgrade` or `Older build` row disables confirmation with `This would install an older build.` An `Unknown direction` row warns and renames the button **Confirm replacement**.
- **Install.** (native app) **Confirm update** shows `Working on <destination>…`. Expect `Updated local CLI and helpers.`, `Updated This Mac. Reopening the app in the new version…` when the running app changed, or `Verified on <host>.` when only machines changed. The old build is at `.nikothine-backups/previous` beside each installation.
- **Machines review.** (native app) The same card offers **Review updates** only when something can change. The **This Mac** row lists app, CLI and helpers, and its own **Update this Mac** reviews only local parts.
- **One machine.** (needs SSH) **Check** or **Check all** fills `Installed`, `Available` and `Backup`. **Review update**, **Review installation** or **Preview uninstall** opens the shared review. Success says `Reconnect or reopen the app to use the changed build.`
- **Remote rollback.** (needs SSH) **Preview rollback** shows `Roll back on <host>`. **Confirm rollback** swaps the installed and backup builds.
- **Local rollback.** (native app) With a backup, **nikothine on this Mac** offers **Roll back…**. `Roll back nikothine?` lists each part with **Now**, **After** and **Where**. **Confirm rollback** swaps them and shows `Rolled back. Reopening nikothine in the restored version…`. Afterwards the badge is `Rolled back`, the sidebar stays quiet and **Install again…** can reinstall that commit. `nikothine update --rollback` does the same in a terminal.
- **Linux helpers.** (native app) With helpers installed, the review lists them and progress adds `Building the Linux helpers…`. Without the cross toolchain the update finishes, explains `Linux helpers (…) were skipped.` and waits for **Reopen now**. Later **Update Linux helpers** builds only those.
- **Menu.** (native app) **Check for updates…**, or **Update available…** after a check found a newer commit, opens Settings and checks again.
- **CLI update.** (needs SSH) `nikothine update <host>` installs at once and prints `<host>: updated <path>`. `v cli -- update` is refused by the helper.
- **Proof.** `v proof updates/browser` and `v proof updates/machines-browser` write to `.ui-shots/verify/updates/`. Save the `--version` output there.

## Gotchas

- Updating from source needs Git access to the repository and the build tools (Rust, Node, pnpm) on This Mac. It builds in `~/Library/Caches/nikothine/source` and leaves other machines alone. Only one update runs at a time.
- The source is the repository the build came from, branch `main`. `~/Library/Application Support/nikothine/update.json` with `{"repository": "…", "branch": "…"}` overrides it.
- `nikothine update` targets `/Applications/nikothine.app` even with another `HOME`. Never run it from a fixture.
- A build on the same commit counts as up to date even with uncommitted changes. An unpushed commit is treated as outside `main`, not as newer. Without an installed CLI, an update adds one at `~/.cargo/bin/nikothine`.
- Updating from source is hidden while another machine is selected.
- Local builds come from this Mac: installed copies, bundled helpers and release builds in the checkout it was built from. Checkout builds count only when clean, from another commit and newer. `NIKOTHINE_APP`, `NIKOTHINE_CLI` and `NIKOTHINE_HELPERS` name a build directly. Debug builds are not offered.
- The CLI row exists only for `~/.cargo/bin/nikothine` or `~/.local/bin/nikothine`. Helpers live in `~/Library/Application Support/nikothine/helpers/`; `scripts/build-linux-helpers.sh --install` puts them there.
- Remote targets are Macs with Apple silicon or Intel (`~/Applications/nikothine.app`; a release build downloads the app for the other chip after confirmation) and Linux (`~/.local/bin/nikothine`). Bulk updates skip machines with no nikothine yet or where `Another installation may take precedence.`
- `nikothine update <host>` has no preview. It still refuses a known downgrade.
- If a managed machine fails in a combined update, `This Mac was not updated.` Machines and parts already updated stay updated.
- Only one previous build is kept. Rollback restores executables only; use [History](./activity.md) for agent changes.
- The menu item and sidebar notice follow only the source check. They ignore managed machines and local builds.
