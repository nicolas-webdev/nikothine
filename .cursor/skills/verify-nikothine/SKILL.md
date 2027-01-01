---
name: verify-nikothine
description: Drive the nikothine desktop UI and CLI against a disposable agent home and capture proof. Use after changing nikothine behavior, to reproduce a bug, or to check a feature in the feature map.
---

# Verify nikothine

The [feature map](features/README.md) says what each feature does and how to prove it. The helper is `.cursor/skills/verify-nikothine/scripts/verify-nikothine`, written `v` in the map.

```bash
v() { .cursor/skills/verify-nikothine/scripts/verify-nikothine "$@"; }
```

## Launch

```bash
cargo build --release -p nikothine-cli --locked
pnpm install --frozen-lockfile
v seed              # prints the fixture home
v launch-browser    # prints: ready http://localhost:5317 home=...
v open '#/' --reset # clean UI state; --first-run shows onboarding
```

`open` returns once the main pane has content and no loading placeholder. The browser UI is the real frontend over the real CLI. It needs `agent-browser`.

- `v seed --minimal` gives one Codex skill. `v seed --empty` gives no agents.
- `v github` replaces the signed-out `gh` with a stand-in GitHub. Every fixture under the same state folder shares it.
- `v github-sync <home>` connects a fixture to that stand-in and syncs it once.
- `v stand-in skills [rev]` serves GitHub skills offline, and `v stand-in proposal` makes Codex propose a repair.
- A second home: `two="$(v seed "${NIKOTHINE_VERIFY_STATE:-/tmp/nikothine-verify}/two")"`, then `HOME_FOR_VERIFY="$two" v cli -- scan`.
- Parallel runs: set `NIKOTHINE_VERIFY_STATE` and `NIKOTHINE_VERIFY_PORT` per run.
- `v seed` again resets the fixture while the server runs. `v open` keeps saved UI state such as snapshots and server sets. `v open --reset` clears it.

## Doctor

`v doctor` checks the CLI build, warns when it is stale, confirms the fixture was seeded here, and confirms the server is ours and serves that fixture. Expect `browser=http://localhost:5317`. Run it before the first drive and after anything surprising.

## Drive

| Command | Does |
| --- | --- |
| `v go '#/skills'` | Move to a route inside the open UI |
| `v click button "Review problems"` | Click by role and accessible name. Exact, then prefix, then substring. Ambiguity fails |
| `--in main`, `--nth 2` | Narrow a click or fill. An open dialog is the default scope |
| `v fill textbox "Snapshot name" "Base"` | Fill a field |
| `v select combobox "Skill switches" "Match Codex"` | Choose an option |
| `v expect "No eligible changes."` | Wait for text, fail if absent |
| `v see [CSS]` | Accessibility tree of the dialog or main pane |
| `v browser press Meta+k` | Any other `agent-browser` command |
| `v cli -- scan --json` | Run the CLI inside the fixture |
| `v check-map` | Check the feature map after editing it |
| `v sums` | Checksums of the fixture's agent files |

The sidebar has five sections, Home, Agents, Profiles, Sync and Activity (⌘1 to ⌘5), each with its tabs above the page. The [feature map](features/README.md) lists them. Older names keep their routes: Problems is `#/repair`, History `#/activity`, Snapshots `#/setup`.

Routes: `#/`, `#/setup`, `#/project`, `#/sync`, `#/sync/github`, `#/sync/machines`, `#/discover`, `#/discover/servers`, `#/skills`, `#/skills/<name>`, `#/mcp`, `#/mcp/sets`, `#/gateway`, `#/instructions`, `#/library`, `#/profiles`, `#/repair`, `#/repair/<id>`, `#/activity`, `#/monitoring`, `#/machines`, `#/compare`, `#/agents`, `#/agents/<id>`, `#/machine`, `#/settings`, `#/settings/updates`, `#/settings/appearance`, `#/settings/tools`, `#/settings/sync`, `#/settings/sources`, `#/settings/about`, `#/profiles/<id>`, `#/mcp/<agent>`.

For the layout suite run `NIKOTHINE_DEV_HOME=/tmp/nikothine-verify/home node apps/desktop/scripts/check-layout.cjs` with Playwright WebKit on `NODE_PATH`. It uses port 5317 unless `NIKOTHINE_VERIFY_PORT` is set, and `NIKOTHINE_SHOTS` moves its screenshots.

### Native app

Steps marked `(native app)` or `(needs SSH)` cannot run in the browser. Use a separate bundle with its own storage:

```bash
v build-native
v launch-native     # copies it into the fixture and starts it there
agent-desktop snapshot -i --app "nikothine Verify"
```

Act on refs with `agent-desktop click '<ref>'`. The copy has no `nikothine://` handler. Launching can take focus. `v cleanup` stops it.

## Evidence

`v proof <feature>/<name>` writes a snapshot and a screenshot to `.ui-shots/verify/<feature>/` (override with `NIKOTHINE_VERIFY_EVIDENCE`). Capture before and after the action. For a write, save `v sums` before, after preview, after apply and after Undo. For the CLI keep the command, exit code and the fields checked.

## Cleanup

`v cleanup` closes the browser session, stops the server this run started and removes seeded homes. Evidence stays.

## Safety

- The helper refuses any home it did not seed, and refuses `cli -- update`. `nikothine update` can replace `/Applications/nikothine.app` even from a fixture home.
- Fixture agents are stubs that only answer `--version`. The real `gh` is shadowed. Commands in `/opt/homebrew/bin` and `/usr/local/bin` are still visible, so counts can differ on a Mac with agents installed there.
- Discover and public Library imports read from public sites. Never confirm a GitHub, SSH or update write outside a fixture.
