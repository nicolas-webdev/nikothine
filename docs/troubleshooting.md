# Troubleshooting

Fixes for common problems with installing nikothine, scanning agents, applying changes, syncing and connecting to other machines or a gateway.

## Installing and starting

### macOS will not open the app

The build is not notarized by Apple. Open **System Settings → Privacy & Security** and choose **Open Anyway**. See [first launch](getting-started.md#first-launch-from-a-manual-download).

### The installer stops with an error

The message names the cause. A failed checksum installs nothing, so try again. If a file that is not nikothine is in the way, move it or choose another folder with `NIKOTHINE_BIN_DIR` or `NIKOTHINE_APP_DIR`. On a Mac, a command outside `~/.local/bin` and `~/.cargo/bin` cannot update or roll back itself. Run the installer again with the same `NIKOTHINE_BIN_DIR` to update it.

### macOS says the app is not supported on this Mac

You downloaded the Apple silicon build on an Intel Mac. Get the Intel build from [manual downloads](getting-started.md#download-manually), or use the installer, which picks the right one.

### `nikothine: command not found`

The installer puts the command in `~/.local/bin`. Add that folder to your `PATH` in `~/.zshrc` or `~/.bashrc` and open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

If `nikothine --version` shows an unexpected version, run `which -a nikothine` to find other copies, such as one in `~/.cargo/bin`.

### The app stops at startup because its data is damaged

nikothine never overwrites a damaged `app-data.json`. Restore `~/Library/Application Support/nikothine/app-data.json` from a backup, or move it aside and [import an export](app-data.md#back-up-and-restore).

### The menu bar icon is missing

When the menu bar is full, macOS hides extra icons. Hold Command and drag icons to make room.

## Agents and skills

### An agent is not found

nikothine looks for the agent's command and its standard folder, such as `~/.claude` or `~/.codex`. Start the agent once so it creates that folder, then press ⌘R. Custom config locations set through environment variables are not read. See [an agent's folder was moved](#an-agents-folder-was-moved).

### An agent's folder was moved

nikothine reads and changes only the standard folders. If `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`, `XDG_CONFIG_HOME` or `OPENCODE_CONFIG_DIR` points elsewhere, the app and `nikothine scan` say so, and what they show for that agent may be incomplete. nikothine checks its own environment and plain assignments in common shell startup files such as `~/.zshrc` and `~/.bashrc`. To have nikothine manage a moved folder, link the standard folder to it, for example `ln -s ~/elsewhere/codex ~/.codex`. Sync still skips linked folders.

### The scan is incomplete

A settings file could not be read. Check that file for syntax errors and permissions, then read again.

### nikothine disagrees with what an agent shows

Run `nikothine verify`. It compares the scan with what Codex, Grok Build and OpenCode report themselves. For OpenCode, its server must be running. Please [report](https://github.com/nicolas-webdev/nikothine/issues/new/choose) differences it cannot explain, with the agent's version.

### A change has no effect in my agent

Open sessions keep their old setup. Start a new session.

### Usage shows unknown

The agent has no recorded skill use, or its logs cannot be read. Antigravity's usage is always unknown.

### A skill has no switch or delete button

The skill page gives the reason. Usually the agent has no switch for it, or a plugin or installer owns it.

## Changes and undo

### "Changed since the preview"

A file changed after you opened the preview, so nothing was written. Read again and review the new preview.

### Undo says a file was edited after the change

Undo will not overwrite newer edits. If you made a later change to the same file with nikothine, undo that one first. Otherwise edit the file by hand.

### A file is protected

Remove the protection in **Settings → Command-line tools → File protection**, or make the change yourself.

### A file belongs to an installer

The file is listed in `managed.json`, or it lives in a package manager's store. Change it at its source, or edit the list. See [files managed by another tool](skills.md#files-managed-by-another-tool).

### A repair is blocked by a kept difference

Open **Sync → Between agents** and choose **Review again** on that item, or clear its exclusion in the Library.

## Discover and GitHub

### "GitHub's limit on requests is used up"

Without a sign-in GitHub allows about 60 requests an hour. Wait, or install the [GitHub CLI](https://cli.github.com) and run `gh auth login`.

### Search in Discover fails

Check your connection. If skills.sh is unavailable, paste a GitHub repository such as `owner/repository` instead.

### "Sync needs the GitHub CLI"

Install it from [cli.github.com](https://cli.github.com) or with `brew install gh`, run `gh auth login`, then choose **Check again**.

### "You are not signed in to GitHub"

Run `gh auth login` and check with `gh auth status`.

### A repository is refused because it is public

GitHub sync and shared rules work only with private repositories.

### A skill is left out of sync

Expand the list of left-out items for the reason. Common ones are copies that differ on this Mac, a possible secret, hidden or non-text files, and skills over 512 KB.

### "Another Mac synced at the same moment"

Nothing was sent. Choose **Compare again** and retry.

## Other machines

### "SSH could not connect"

Run `ssh -o BatchMode=yes <host> true` in Terminal. It must succeed without any prompt. Connect once interactively to accept the host key, and load your key into `ssh-agent` if it has a passphrase. Enter the port in the separate **Port** field.

### "SSH connected, but nikothine is missing"

Install nikothine on that machine, or [install it from this Mac](machines.md#install-or-update-nikothine-on-a-machine).

### "Unexpected SSH reply"

Update nikothine on both machines. Make sure shell startup files on the other machine print nothing for non-interactive sessions.

### "That machine has an older nikothine"

Update it in **Sync → Manage machines** and reconnect. SSH uses the first copy found in `~/.local/bin`, `~/.cargo/bin`, `~/Applications`, `/Applications` and then `PATH`, so an old copy early in that list wins.

### The connection dropped during a change

Reconnect and look in **Activity → History** before trying again.

## Gateway

### The address is refused

Use the address of your gateway itself, such as `https://gateway.example.com`, not the page of your hosting provider. A gateway on another machine needs `https://`.

### "The gateway sent a redirect" or does not answer like a gateway

Check the address. On Vercel, use the production address and turn off Deployment Protection for it. See [gateway troubleshooting](../apps/gateway/README.md#troubleshooting).

### "This Mac no longer has access"

The machine was revoked. Choose **Connect again**.

### An agent sees no tools

Grant access in the agent's profile in the dashboard, check that the connector is signed in, and restart the agent session. `nikothine gateway status` shows what each agent may use.

### You forgot the gateway password or are locked out

If too many wrong guesses locked sign-in, use a passkey or a browser you signed in from before. On your own server, `docker compose exec gateway node server.mjs unlock` or `npm run unlock` lifts the lock.

Otherwise set a new `GATEWAY_PASSWORD` and restart or redeploy the gateway. This signs out every browser and removes passkeys. Connected services and machines are kept. See [recovery](../apps/gateway/README.md#recovery).

### `nikothine gateway login` finds no owner key

Most gateways need none. Open your gateway in the browser and sign in with the password you chose during setup. If yours uses an [owner key](gateway.md#sign-in-with-an-owner-key), save it with `nikothine gateway owner save <url>`. On a Mac, run the login on the Mac itself rather than over SSH, so that it can ask for Touch ID.

## Updates

See [when an update fails](updates.md#when-an-update-fails). To go back to the previous version, run `nikothine update --rollback`.

## Still stuck?

[Open an issue](https://github.com/nicolas-webdev/nikothine/issues/new/choose) with your nikothine version, your macOS or Linux version and the steps to reproduce. Remove private paths, names and secrets first. Report security problems privately, as described in the [security policy](../SECURITY.md).
