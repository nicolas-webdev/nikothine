# Skill page

A skill page shows which agents load one skill, where its copies live and whether they differ. From here you switch it, give it to other agents, make copies the same, delete a place or share it.

## Sub-features

- `skill-agents` shows state, use and problems per agent, and every folder or link.
- `skill-switch` turns the skill on or off in one agent.
- `skill-add` gives the skill to another agent as a link, copy or move, or copies it to several at once.
- `skill-sync` replaces the other copies with links to one chosen copy.
- `skill-delete` moves one place to the Trash after a preview.
- `skill-compare` shows the lines that differ between versions.
- `skill-safety` lists risky text found in each copy.
- `skill-share` copies an install command or link, or starts a profile with the skill.

## How to get to it (user POV)

- Open a skill from [Skills](./skills.md), [Search](./search.md), an [agent page](./agent-list.md) or a [problem](./repair.md).
- Open `#/skills/<name>`.

## Driving it with verify-nikothine

Preconditions:

- The browser UI is open on a fresh default fixture. Save `v sums`.
- Comparing versions and Finder need the native app.

- **Open.** `v open '#/skills/verify-notes'` shows `Loaded in 3 of 3 agents`, two places marked `Same copy` and `No known risky patterns found.` under **Safety check**.
- **Switch.** `v click switch "verify-notes in Codex"` applies at once. The bar reads `Turn off verify-notes in Codex` and `v sums` changes. `v click button "Undo"` restores both.
- **Give.** `v go '#/skills/verify-solo'`, then `v click button "Give to Codex…"`. **Link** is chosen. `v click radio "Copy"` previews a new `~/.codex/skills/verify-solo` and `v sums` is unchanged. `v click button "Copy"` reports `Copy verify-solo to Codex` and changes `v sums`. Undo.
- **Link.** `v click button "Add…"`, then `v click button "Link"`. The new place reads `Link to ~/.claude/skills/verify-solo`. Undo.
- **Nothing to give.** `v go '#/skills/verify-trashed'` offers **Delete…** but no **Add…** or **Give to…**, because its only copy is in the trash. `v go '#/skills/verify-broken'` offers no sharing and says `There is nothing to check`.
- **Delete.** `v click button "Delete…"` warns `Claude Code and Grok Build lose the skill.` and `v sums` is unchanged. `v click button "Delete"` shows `This skill is gone` and changes `v sums`. Undo brings the page back.
- **Sync.** `v go '#/skills/verify-drift'` labels the copies `Version A` and `Version B`. `v click button "Use everywhere…" --nth 2` keeps the Codex copy and previews the changed lines. `v sums` is unchanged. `v click button "Sync"` replaces the Claude Code folder with a link. Undo.
- **Compare (native app).** Under **Differences**, pick a **First version** and **Second version** to see `2 lines differ` with removed and added lines. The browser shows `Could not compare` instead, though the sync preview still shows the lines.
- **Finder (native app).** The folder icon `Show ~/.claude/skills/verify-drift in Finder` reveals the folder. The browser hides it.
- **Share.** `v click button "Share in a profile…"` opens a new [profile](./profiles.md) with `1 skill chosen`.
- **Recorded source.** Add `{"skills":{"verify-shared":{"source":"example/skills","sourceType":"github"}}}` by hand as `~/.agents/.skill-lock.json` in the fixture and `v open '#/skills/verify-shared'`. **Copy install command**, **Copy skills.sh link** and **Open on GitHub** appear. The place offers **Copy…** and says `Remove it with npx skills remove verify-shared -g` instead of **Delete…**.
- **Several agents.** Add a skill by hand as `~/.grok/skills/verify-grok/SKILL.md` in the fixture and open its page. `v click button "Give to more agents…"`, then `v click button "Select all"`. `v click button "Copy to 2 agents"` creates both folders and one Undo removes them.
- **Proof.** `v proof skill/sync-preview` on the sync dialog, saved under `.ui-shots/verify/skill/`. Confirm `v sums` matches the seed after each Undo.

## Gotchas

- Only a switch skips the preview. Every other change shows **What changes** first.
- **Use everywhere…** also appears for identical copies, because it turns them into links.
- Giving to several agents at once needs one version of a skill you added yourself, on this Mac. Otherwise the dialog says `It can go to one agent at a time.` and why.
- Skills from plugins, an agent, a claude.ai account or the skills installer explain why they stay instead of offering **Delete…**.
- fx has no skill switch. A broken link has none either. Skills that exist only in the trash, as a broken link or unreadable cannot be given to another agent.
- A skill installed through [Discover](./discover.md) names its repository with `Installed from GitHub with nikothine`.
- The **Skills** link above the title drops earlier filters. **Back** keeps them.
