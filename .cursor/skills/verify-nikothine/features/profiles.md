# Profiles

A profile is a named set of skills that you turn on or off together in one agent, several or all. You can share profiles as a file or text, with optional skill files and MCP server sets attached.

## Sub-features

- `profiles-new` creates a profile from the skills loaded now, from one agent, or by hand.
- `profiles-turn` previews turning a profile on or off, or using only its skills.
- `profiles-edit` edits, duplicates and deletes profiles and keeps your draft when one changed elsewhere.
- `profiles-browse` filters, sorts and compares profiles.
- `profiles-share` exports and imports profiles, optionally with skill files and server sets.

## How to get to it (user POV)

- Choose **Profiles** in the sidebar or press ⌘3. The **Skill profiles** tab lists them. Also `#/profiles` or `#/profiles/<id>`.
- Choose **Save current as Profile** on [Home](./home.md) or in search, choose **Save current skills as a profile** in [onboarding](./onboarding.md), or **Share in a profile…** on a [skill page](./skill.md).
- The [menu bar](./menu-bar.md) has **Switch skill profile**.

## Driving it with verify-nikothine

Preconditions:

- A fresh default fixture (`v seed`, `v launch-browser`) and a saved `v sums`. It has no profiles.
- Keep exported files outside the fixture, here `/tmp/setup.json`.

- **Save current.** `v open '#/profiles'` shows `No profiles yet`. `v click button "Save current as Profile"` chooses 6 skills, each once. `v click button "Clear these 6"`, `v click button "Undo"`, `v fill textbox "Name" "Daily"`, `v click button "Save"`. The profile opens and `v sums` is unchanged.
- **One agent.** `v go '#/profiles'` shows `Matches current skills`. `v select combobox "Save skills from one agent" "Codex · 3 skills"` starts with the 3 skills Codex loads. `v click button "Cancel"`.
- **Create.** `v click button "New profile"`, `v fill textbox "Name" "Focus"`, `v click checkbox "verify-notes"`, `v click checkbox "verify-off"`, `v click button "Save"`. `v click button "Codex"` expands its row and shows `Absent (1)`.
- **Switch.** `v click button "Use only these…" --in '[aria-label="Claude Code"]'` says `This turns on 1 skill and turns off 2 skills outside this profile.` `v sums` is unchanged. `v click button "Use only"` changes it and Claude Code shows `2 of 2 loaded`. `v click button "Undo"` restores `v sums`.
- **Several agents.** `v click button "Choose agents"`, `v click checkbox "Include Claude Code"`, `v click checkbox "Include Codex"`, `v click button "Turn off…"`. The preview covers only those two. `v click button "Cancel"`.
- **Edit and copy.** `v click button "Edit"`, `v click checkbox "verify-solo"`. `v click button "Cancel"` asks before discarding, so `v click button "Keep editing"`. `v click button "Review changes…"`, `v click button "Save"` gives `3 skills`. `v click button "Duplicate"` and `v fill textbox "Name" "focus"` shows `Name already in use.` Save it as `Spare`.
- **Conflict and delete.** Edit `Spare` with `v fill textbox "Description" "mine"`, run `v cli -- profile save Spare verify-drift`, then `v click button "Save"`. `This profile was changed elsewhere` offers `v click button "Save as new"`. `v click button "Delete…"`, `v click button "Delete"`, then `v click button "Undo"` restores the copy.
- **Browse and compare.** `v cli -- profile save Gap verify-notes verify-gone`, `v open '#/profiles'`. `v select combobox "Profile status" "Missing skills (1)"` shows `1 of 4 profiles`. `v click button "Clear filters"`. `v select combobox "Actions for Gap" "Compare…"`, `v select combobox "Compare with" "Focus"` shows `Only in Gap`, `In both` and `Only in Focus`. `v click button "Open profile"`, `v click button "Missing (1)"` shows `Not on this machine`.
- **Attach and export.** `v go '#/mcp/sets'`, `v click button "Save as…"`, `v fill textbox "Set name" "Tools"`, `v click button "Save set"`. `v go '#/profiles/focus'`, `v click button "Share…"`, `v click checkbox "Tools 3 switches"`, `v click switch "Include the files of your own skills"`. Expect `Files of 3 skills`. `v click disclosure "Review setup text"` shows the text. `v browser download 'dialog[open] footer button:last-child' /tmp/setup.json` saves it.
- **Import.** In `#/mcp/sets` select `Tools` under `Start from` and `v click button "Delete set"` twice. `v cli -- profile delete Focus`, `v open '#/profiles'`, `v click button "Import a setup…"`. Pasting `nope` into `Or paste the text` and `v click button "Read the text"` reports incomplete JSON. Paste the file's contents instead. `Tools · 3 matching switches of 3` appears and import waits: `Save or leave out 1 attached server set first.` `v click button "Save 1 new set"`, then `v click button "Import 1 profile"`. Expect `Imported 1 profile` and unchanged `v sums`.
- **Replace and add skills.** Import the same text with every `verify-solo` renamed `verify-extra`. The set reads `Already saved`. `v click switch "Also add 1 new skill"` previews `~/.agents/skills/verify-extra` with `v sums` unchanged. `v click checkbox "Replace 1 existing profile"`, `v click button "Import 1 profile"` adds the skill. `v click button "Undo"` removes only the skill.
- **No agents.** `v open '#/profiles/focus' --state empty` shows `Install a coding agent to turn these skills on or off.` Edit and Share remain.
- **Proof.** `v proof profiles/list` writes `.ui-shots/verify/profiles/list.png` and its snapshot.

## Gotchas

- Saving, editing and deleting profiles never switches skills. A deleted profile can be restored only until you leave Profiles.
- `verify-off` is off in Claude Code but loaded by Grok Build, so **Save current as Profile** includes it.
- Server sets are attached to the export, not to a profile. Import waits until new attached sets are saved or **Import without this set** is ticked, and the [CLI](./cli.md) ignores them. Review saved sets in [Server sets](./server-sets.md). **Combine with MCP in Snapshots…** opens [Snapshots](./setups.md).
- Import never replaces a skill you have. Replacing a profile cannot be undone. Turn on the skill switch before approving a replacement, since it clears that approval.
- (needs SSH) On another machine, import asks **Send for preview** first and server sets are not offered for export and attached ones are left out on import, with a notice. (native app) **Save as file…** opens a save dialog. In the browser, paste text rather than using **Choose a file…**.
- fx has no skill switch, so profiles leave its skills alone.
