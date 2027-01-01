# GitHub sync

GitHub sync keeps profiles, ignored problems and, by choice, personal skills and instructions the same across Macs through a private `nikothine-settings` repository. Each Mac can also upload a list of its MCP server names and switches. It is the **GitHub** tab in [Sync](./sync.md).

## Sub-features

- `github-connect` turns sync on through the signed-in `gh` command and creates the private repository if needed.
- `github-preview` lists uploads and downloads, the files inside each, and the edits to this Mac before anything moves.
- `github-auto` moves profile and ignored-problem edits, and uploads edits to already synced skills, without a click.
- `github-conflict` asks which side to keep when both changed.
- `github-history` lists versions on GitHub and restores one there.
- `github-includes` switches skills, personal instructions and the MCP list on or off.
- `github-servers` compares another Mac's saved MCP list and can match local switches after review.
- `github-off` stops syncing this Mac and leaves the repository.

## How to get to it (user POV)

- Choose **Sync**, then the **GitHub** tab, or open `#/sync/github`.
- Choose **Review GitHub sync** on [Home](./home.md) when changes wait and no problem is open, or **Open Sync** under **Sync with GitHub** in [Settings](./settings.md).
- Search for **GitHub sync** in the toolbar. [History](./activity.md) links here for pending or failed syncs.

## Driving it with verify-nikothine

Preconditions:

- Default fixture from `v seed`, browser UI running, `v sums` recorded, and no earlier stand-in GitHub in the state folder (`v cleanup` removes it).
- A second home: `two="${NIKOTHINE_VERIFY_STATE:-/tmp/nikothine-verify}/two"; v seed --minimal "$two"; v github "$two"`.
- The CLI has no public GitHub sync command. `v github-sync "$two"` connects the second home, with skills and the MCP list, and syncs it once.

- **Signed out.** `v open '#/sync/github'`. `v click button "Sign in with GitHub"` says `A terminal opens only from the app`. `v click button "Turn on sync"` says `you are not signed in to GitHub`.
- **Connect.** `v github`, then `v click button "Turn on sync"`. Expect `4 to upload`, `Nothing to download` and `Nothing moves until you click`. `v click disclosure "1 file" --nth 1` shows `SKILL.md`.
- **Differing copies.** `v click disclosure "1 thing left out"` shows `verify-drift: copies differ on this Mac`.
- **First upload.** `v click button "Upload 4 changes"`. `v expect "GitHub sync is up to date"`. `v sums` is unchanged and **Versions on GitHub** has one entry marked `Now`.
- **Second home.** Add `~/.codex/config.toml` by hand in `$two` with `[mcp_servers.linear]`, `url = "https://mcp.linear.app/mcp"` and `enabled = false` on separate lines. `v github-sync "$two"`. `v sums "$two"` lists `.agents/skills/verify-solo/SKILL.md`.
- **Automatic.** `v cli -- profile save Focus verify-notes`, then `v click button "Compare again"`. `v expect "Uploaded Focus"` without another click.
- **Download and undo.** Append a line to `$two/.agents/skills/verify-solo/SKILL.md`, `v github-sync "$two"`, `v click button "Compare again"`. Expect `1 to download` and `Files that change on this Mac`. `v sums` is unchanged. `v click button "Download 1 change"` changes it. `v click button "Undo"` restores it and shows `You undid the download.` `v click button "Upload 1 change"`, wait for `up to date`, then `v github-sync "$two"`.
- **Conflict.** Append different lines to `verify-solo` in both homes, with `v github-sync "$two"` for the second. `v click button "Compare again"` shows `Changed on both sides`. `v click radio "Keep this Mac"` shows `Upload: replaces the version on GitHub`. `v click radio "Skip"` clears it. `v click radio "Keep GitHub"` shows `Download: replaces the version on this Mac`. `v sums` holds until `v click button "Download 1 change"`.
- **History.** `v click button "Go back to this" --nth 1`, then `v click button "Restore this version"`. A `Go back to version` entry appears and a download waits. `v click button "Download 1 change"` brings back the earlier file.
- **Instructions and MCP list.** `v click switch "Personal instructions"`. `v click disclosure "Read .claude/CLAUDE.md"` shows the text. `v click switch "A list of this Mac"`, then `v click button "Upload 3 changes"`.
- **Match a switch.** Under **MCP servers from Mac …**, `linear` in Codex is off there and on here. `v click button "Review 1 switch…"`. `v sums` is unchanged. `v click button "Apply 1 change"` changes it. `v click button "Undo"` restores it.
- **Turn off.** `v click button "Turn off sync"` returns to `Sync is off`.
- **Sign in.** (native app) **Sign in with GitHub** opens Terminal for `gh auth login`.
- **No GitHub CLI.** (native app, on a Mac without `gh`) The page says `Sync needs the GitHub CLI, which is not on this Mac.`, points to cli.github.com and offers **Check again**. **Turn on sync** is disabled.
- **Proof.** `v proof github-sync/preview` and `v proof github-sync/conflict` write to `.ui-shots/verify/github-sync/`.

## Gotchas

- Never run these steps against a real GitHub account. The repository button opens real github.com even with the stand-in.
- The first sync, new skills, instructions, MCP lists, deletions and every file change on this Mac wait for a click. While one waits, everything else waits too.
- A skill whose personal copies on this Mac differ is left out in both directions as `copies differ on this Mac`. Make the copies identical, for example with [Problems](./repair.md), to sync it. Identical copies sync together, and a download or deletion applies to all of them. A new skill lands in `~/.agents/skills`.
- Restoring a version can apply profile and ignored-problem changes here at once. Changed files and deletions wait for review.
- Files that look like they hold a credential appear under `… left out, in both directions`, as do skills with differing copies.
- Other Macs' MCP lists show only when this Mac's list is on. They hold no addresses or keys. [Server sets](./server-sets.md) are shared separately.
- Over SSH the status line says `On this Mac only`.
