# Library

Library keeps your master copies of skills and shared instructions on this Mac. You assign agents to track their copies, then preview and confirm each install or update. Copies from GitHub stay pinned to one revision until you review an update.

## Sub-features

- `library-source` writes, imports, views, edits and removes a master copy.
- `library-assign` assigns, unassigns or excludes an agent and shows the state of its copy.
- `library-apply` previews and applies one copy, or lists every pending assigned copy.
- `library-updates` checks GitHub and saves one or several reviewed upstream updates.

## How to get to it (user POV)

- Choose **Sync** in the sidebar, then the **Library** tab, or open `#/library`.
- Choose **Open Library** under **Instructions** in [Sync](./sync.md), or search for **Library**.
- [Snapshots](./setups.md) links here with **Manage assignments**.

## Driving it with verify-nikothine

Preconditions:

- A fresh default fixture (`v seed`, `v launch-browser`) and a saved `v sums`.
- Agent actions take `--in '[aria-label=Codex]'`, `--in '[aria-label="Grok Build"]'` or `--in '[aria-label="Claude Code"]'`.
- GitHub steps use `v stand-in skills`. The machine step needs the native app and a managed SSH machine.

- **Open.** `v open '#/library'` shows `Add your first skill or instructions`.
- **Import.** `v click button "Import from this Mac"`, `v click button "verify-solo Skill"`, `v click button "Save to Library"`. The row opens with `No agent assigned`. `v sums` is unchanged.
- **Install and undo.** In Codex, `v click button "Assign"` shows `Ready to install`. `v click button "Preview install…"` names `~/.codex/skills/verify-solo` and leaves `v sums` unchanged. `v click button "Install"` shows `Up to date` and changes `v sums`. `v click button "Undo"` restores `v sums` and `Ready to install`.
- **Edit and update together.** Assign Claude Code, which shows `Up to date`. `v click button "Edit"`, `v fill textbox "SKILL.md"` with the full skill and a new body line, `v click button "Review and save…"`, `v click button "Update Library copy"`. Claude Code shows `Update available` and `v sums` is unchanged. `v click button "Preview assigned copies…"` lists an update for Claude Code and an install for Codex. `v click button "Update verify-solo in Claude Code"` changes only that copy. Undo restores `v sums` and Claude Code reads `Update available` again. `v click button "Close previews"`.
- **Exclude.** In Grok Build, `v click button "Exclude…"`, `v fill textbox "Reason" "Keeps its own"`, `v click button "Exclude"`. After `v open '#/library'` the date and reason remain. `v click button "Clear exclusion"`.
- **Shared instructions.** `v click button "Write shared instructions"`, `v fill textbox "AGENTS.md" "- Be brief."`, review and save as above. `v click button "View rules"` shows the text, then `v click button "Done"`. Assigning Codex shows `Local edits` with no preview. Assigning Grok Build shows `Ready to install`.
- **Write and remove.** `v click button "Write a skill"`, `v fill textbox "Name" "verify-new"`, `v click button "Start writing"`, review and save. `v click button "Remove…"`, `v click button "Remove from Library"`. The row goes and `v sums` is unchanged.
- **Stand in for GitHub.** `v stand-in skills` serves the skills `one`, `two` and `web-design-guidelines` for any repository.
- **Import from GitHub.** `v click button "Import from GitHub…"`, `v fill textbox "Repository" "example/skills"`, `v fill textbox "Folder that holds SKILL.md" "skills/one"`, `v click button "Read from GitHub"`, `v click button "Save to Library"`. The row shows `example/skills · aaaaaaa`. Repeat for `skills/two`, then assign and install `two` in Codex and save `v sums` again.
- **Batch update.** `v stand-in skills b` publishes a new revision. `v click button "Check for updates"` shows `2 of 2 sources changed on GitHub.` and `New version on GitHub`. `v click button "Review update…"` then `v click button "Cancel"` keeps `aaaaaaa`. `v click button "Review 2 updates…"` shows both diffs. `v click button "Select all"`, `v click button "Save selected (2)"` reports `Saved 2 updates in the Library.` and previews `two` in Codex with `v sums` unchanged. `v click button "Update two in Codex"` changes it. Undo restores it.
- **Other machine.** (needs SSH) Pick a managed machine under **Agent copies on**. You can assign agents there, but copies show `Not checked` until you select that machine in the sidebar. The browser shows only `This Mac`.
- **Proof.** `v proof library/list` writes `.ui-shots/verify/library/list.png` and its snapshot.

## Gotchas

- `v github` serves no skills for Library. Without `v stand-in skills`, a signed-out fixture reads public repositories from the real GitHub. Real imports need no `gh` sign-in for public repositories.
- Agents that are not on this machine are folded behind **Show N agents not on this machine**, unless one has a saved choice.
- Saving, assigning and excluding never write agent files. Only a confirmed install or update does.
- **Import from this Mac** hides skills whose copies differ, such as `verify-drift`, and skills managed by installers or plugins. Identical copies, such as `verify-notes`, are offered once.
- `Local edits` blocks updates. Undoing an update brings back `Update available`. The last 20 earlier versions are remembered per assignment, and unassigning or excluding forgets them.
- Editing a GitHub copy in Library detaches it from GitHub. **Remove from Library** cannot be undone and leaves installed copies.
- There is one set of shared instructions. Assignments survive reseeding in the same browser session, so start with `v open '#/library' --reset`.
- [Monitoring](./monitoring.md) alerts on assigned copies that drift. [Discover](./discover.md) searches for more skills.
