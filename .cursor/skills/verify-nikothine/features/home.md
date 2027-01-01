# Home

Home is the starting screen for the selected machine. Its heading states how things stand, one main button leads to the next step, and below it are the most pressing problems, a card for each agent and three common tasks.

## Sub-features

- `home-status` states the status in the heading, with agent, skill and MCP server counts below it.
- `home-next` offers one main action: review problems, else waiting [GitHub sync](./github-sync.md) changes, else kept differences in [Sync](./sync.md) that changed. With nothing urgent there is no button.
- `home-problems` lists up to three open problems and links to the rest in [Problems](./repair.md).
- `home-warnings` leaves out warnings only a skill's authors can solve, and links to them quietly when nothing else is open.
- `home-agents` opens an [agent](./agent-list.md) from a card with its skill, problem and instruction token counts.
- `home-tasks` opens [Discover](./discover.md) for skills or servers, and [Profiles](./profiles.md) to save the current skills.
- `home-empty` guides setup when no agent is found.

## How to get to it (user POV)

- Open the app after onboarding, choose **Home** in the sidebar, or press ⌘1.
- Open `#/`.

## Driving it with verify-nikothine

Preconditions:

- `v seed` made the default fixture and `v launch-browser` is serving it.
- `v open '#/' --reset` gave a clean browser state. Save `v sums`.

- **Open Home.** Run `v click link "Home"`. The heading is **3 problems to fix** above `3 agents on this Mac` and the links **7 skills** and **3 MCP servers**. **Activity** in the sidebar counts 3 open problems.
- **Next step.** `v click button "Review problems"` opens `#/repair`. `v go '#/'` and `v click link "1 skill links to a folder that is gone"` open that one problem.
- **Common tasks.** Back on Home, `v click link "Add a skill"` opens `#/discover/skills`, **Connect an MCP server** opens `#/discover/servers` and **Save current as Profile** opens `#/profiles/new?from=current`.
- **Open an agent.** The Codex card shows 3 skills, 2 open problems and 24 instruction tokens. Run `v click link "Codex" --in main`. The agent page heading is Codex.
- **Changed difference.** `v go '#/sync'`, `v click button "Keep as is : verify-solo"`. For each of `trash`, `broken-links` and `out-of-sync`, run `v go '#/repair/<id>'` and `v click button "Ignore"`. Run `v cli -- off verify-solo claude` and `v open '#/'`. Expect **1 kept difference changed**. `v click button "Review difference"` opens `#/sync?view=skills`.
- **Waiting GitHub changes.** `v seed`, `v github`, `v open '#/sync/github' --reset`, `v click button "Turn on sync"`. Ignore the three problems as above and `v go '#/'`. Expect **4 GitHub changes to review** and a count on **Sync** in the sidebar. `v click button "Review GitHub sync"` opens `#/sync/github`.
- **Warnings for authors.** `v seed`. By hand, add a described skill `~/.agents/skills/verify-managed/SKILL.md` with `$ARGUMENTS` in its body and write `{"skills":["verify-managed"]}` to `~/Library/Application Support/nikothine/managed.json`. `v open '#/' --reset` still says **3 problems to fix**, with **1 more** below the list. Ignore the three problems and `v go '#/'`: **Everything looks good**, **1 warning for skill authors** and no count on **Activity**.
- **Nothing to repair automatically.** In that fixture, write `~/.codex/skills/verify-bare/SKILL.md` whose front matter holds only `name: verify-bare`. `v open '#/'` says **1 problem to look at** with **Review problem**.
- **No problems.** `v seed --minimal` and `v open '#/'` show **Everything looks good** and `Nothing urgent right now.` with no main button.
- **No agents.** `v seed --empty` and `v open '#/'` show **No coding agent found** and **Set up your first agent** with **Look again**, **Connect a machine** and **Open Profiles**.
- **Proof.** On the default fixture, run `v proof home/problems`. `.ui-shots/verify/home/problems.png` and its snapshot show the heading, **Review problems** and the three problems.

## Gotchas

- Home changes no files. Repairs, the shared repair prompt and flagged plugins are in [Problems](./repair.md). Earlier changes are in [History](./activity.md).
- The heading says **to fix** when at least one counted problem has a known repair, otherwise **to look at**.
- Open problems take precedence, so waiting GitHub changes and changed differences show only as the sidebar count or in Sync while any problem is open.
- While GitHub is still being checked, the line under the heading says `Checking GitHub sync…`.
- Agent cards still count warnings for authors. **Instructions unknown** is not 0. After an incomplete scan the counts end in **found so far**.
- `--state empty` forces an empty state. Prefer `v seed --empty`.
