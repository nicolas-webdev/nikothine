# CLI

The `nikothine` command reads the same agents, skills, usage, instructions and machine readings as the app, and makes the same undoable skill changes. Most changes only preview until `--apply`.

## Sub-features

- `cli-version` prints the build identity with `--version`: release, commit and build time.
- `cli-scan` lists agents and skills with `scan`, and one skill in every agent with `show <skill>`.
- `cli-usage` counts skill use from agent logs with `usage`.
- `cli-instructions` lists instruction files and estimated tokens with `instructions [folder]`.
- `cli-status` prints CPU, memory and disk use with `status`, plus token readings when a supported tool reports them.
- `cli-verify` compares the scan with what each agent reports, using `verify`.
- `cli-fix` lists, previews and applies known repairs with `fix [name] [--apply]`.
- `cli-switch` turns one skill on or off in one agent at once with `on` and `off`.
- `cli-edit` previews and applies `add`, `delete` and `sync` for one skill.
- `cli-undo` lists changes with `undo` and takes one back with `undo <id>`.
- `cli-profiles` manages profiles with `profiles` and `profile show|save|delete|on|off|only`.
- `cli-share` writes profiles to a file with `export` and takes them in with `import`.
- `cli-gateway` connects to a gateway and adds its connectors with `gateway connect|login|owner|status|add|install|uninstall|disconnect|serve`. See [Shared connectors](./gateway.md).
- `cli-self-update` checks for and builds the latest `main` on this Mac with `update [--check] [--force] [--rollback [--yes]] [--restart] [--json]`. Outside the harness.
- `cli-update` installs this Mac's build on SSH hosts at once with `update <host>... [-p port] [--json]`. Outside the harness.

## How to get to it (user POV)

- Run `nikothine --help`, or `nikothine help <command>` for its options. From a checkout use `cargo run --release -- scan`.
- Agents are named `claude`, `codex`, `grok`, `opencode`, `agy` and `fx`.

## Driving it with verify-nikothine

Preconditions:

- `v seed` and `v doctor`. Save `v sums`. The CLI runs inside the fixture, so relative paths start at its home.
- For each change below, `v sums` is unchanged after the preview, changed after `--apply`, and identical again after `v cli -- undo <id>` with the id printed by the change.
- `update` without a host replaces the real installation, even with another `HOME`. `update <host>` needs a disposable SSH host. `v cli -- update` is refused with exit 1.

- **Version.** `v cli -- --version` prints `nikothine-cli 0.2.0+git.<12-char commit>.built.<UTC date>.<Unix time>`.
- **Scan.** `v cli -- scan` lists Claude Code, Codex and Grok Build, `T3 Code runs agents`, `GitHub Copilot inspection only, in the nikothine app`, and a table of `yes`, `off` and `-`. `v cli -- scan --json` has `agents`, `skills` and `servers`.
- **Show.** `v cli -- show verify-broken` says the Codex link points to a folder `which does not exist`. An unknown skill exits 1.
- **Usage and instructions.** `v cli -- usage` marks Claude Code `exact` and the others `inferred`, with an empty table. `v cli -- instructions` shows `~/.codex/AGENTS.md: 24 tokens`. `v cli -- instructions project` adds `~/project/AGENTS.md`.
- **Status.** `v cli -- status` prints CPU, Memory and Disk. With `--json`, the readings are under `resources`.
- **Verify.** `v cli -- verify` exits 2 with `did not answer` for each stub agent. With real agents, 0 means agreement and 1 an unexplained difference.
- **Fix.** `v cli -- fix` lists `[trash, safe]`, `[broken-links, look first]` and `[out-of-sync, look first]`. `v cli -- fix trash` shows the added lines. `v cli -- fix trash --apply` prints `Fixed:` and an undo id. `v cli -- undo` lists it, `v cli -- undo <id>` prints `Undone:`.
- **Switch.** `v cli -- off verify-solo claude` applies at once and prints `Done:`. `v cli -- on verify-solo claude` restores it. Repeating `on` exits 1 with `it is on already`.
- **Add.** `v cli -- add verify-solo codex` previews a link. `--copy` previews a copy, `--move` warns that Claude Code and Grok Build lose the skill, `--from <folder>` picks the source. Apply the default and undo. `v cli -- add verify-trashed codex` exits 1 with `this skill is in the trash folder of Claude Code`.
- **Delete and sync.** `v cli -- delete verify-solo '~/.claude/skills/verify-solo'` previews a move to the Trash. `v cli -- sync verify-drift` keeps the newer Codex copy, or the one given with `--from`. Apply and undo each.
- **Profiles.** `v cli -- profile save Focus verify-off verify-solo --about "Fixture focus"` leaves `v sums` unchanged. `v cli -- profiles` shows `Focus: 2 skills`. `v cli -- profile on Focus claude` previews one switch, `off` the reverse. `v cli -- profile only Focus claude` previews `1 skills go on and 2 go off`. Apply and undo it.
- **Share.** `two="$(v seed --minimal "${NIKOTHINE_VERIFY_STATE:-/tmp/nikothine-verify}/two")"`, then `v cli -- export Focus --files -o "$two/shared.json"`. With `HOME_FOR_VERIFY="$two"`, `v cli -- import shared.json` suggests `--files`. Add `--files --apply` to get `Imported: Focus` and two skills in `~/.agents/skills`. Undo removes the skills and keeps the profile.
- **Delete a profile.** `v cli -- profile delete Focus` prints `Deleted: Focus`.
- **Self-update.** `(outside the harness)` `nikothine update --check` reports whether `main` has a newer commit. `nikothine update` builds and installs it, and `--force` replaces a guarded build or reinstalls a commit rolled back from. `--rollback` previews and asks before swapping in the backups; `--yes` skips the question. `--restart` reopens the running app. None of these can be combined with a host. See [Updates](./updates.md).
- **Update.** `(needs SSH, outside the harness)` `nikothine update <host>` installs without a preview and prints `<host>: updated <path>`. Any failed host gives exit 1. See [Updates](./updates.md).
- **Proof.** Save each command, its exit code, the checked lines and the `v sums` results under `.ui-shots/verify/cli/`.

## Gotchas

- Quote `~` in paths. An unquoted one expands to your real home before `v` runs.
- `--apply` recomputes the change. It is not tied to an earlier preview.
- `fix --apply` without a name applies only `safe` repairs. `fix <name> --json` lists only that repair and exits 1 for an unknown name.
- `profile only` refuses an agent that would be left with none of the profile's skills on.
- `--json` works for most reads and previews. `show`, `on`, `off` and `profile show` have none, and only profile switches and `import` combine it with `--apply`.
- `on`, `off`, `undo <id>`, `profile save` (which replaces) and `profile delete` act at once. Saving or deleting a profile cannot be undone, and `v sums` does not see profiles.
- `profile only` can turn off every skill in an agent that has none of the profile's skills. The app refuses that.
- Undo refuses when a file was edited since. `fix`, `add` and `sync` respect **Keep as is** choices made in the Mac app, and writes respect file protection from [Settings](./settings.md).
- A missing reading is `unknown` or `null`, never `0`. A build made without Git shows `git.unknown`.
