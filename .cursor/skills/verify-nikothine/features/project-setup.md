# Project setup

Project setup adds fixed Claude Code instructions to `CLAUDE.local.md` in one local Git checkout. You choose from two options, preview the change and can undo it. Global instructions and other agents are not affected.

## Sub-features

- `project-choose` picks the root of a Git checkout with the system folder picker and reads the current choices.
- `project-options` toggles **Plan before editing** and **Check the changes**.
- `project-apply` previews only the managed instructions and writes them to that one file.
- `project-undo` restores the earlier file, or removes a file that the change created.

## How to get to it (user POV)

- Choose **Profiles** in the sidebar, the **Snapshots** tab, then **Project setup** ([Snapshots](./setups.md)).
- Search for **Project setup** with ⌘K ([Search](./search.md)), or open `#/project`.

## Driving it with verify-nikothine

Preconditions:

- `v seed` made the default fixture and `v launch-browser` is serving it.
- Steps marked (native app) need the desktop app with This Mac selected and a disposable Git checkout, such as a new folder where you ran `git init` and wrote a note in `CLAUDE.local.md`.

- **Open.** Run `v open '#/setup'` and `v click button "Project setup"`. The heading is **Project setup** at `#/project`, under the **Snapshots** tab.
- **Open from search.** Run `v go '#/'`, `v browser press Meta+k`, `v fill combobox "Search skills" "Project setup"` and `v browser press Enter`. The same screen opens.
- **Browser limit.** `v expect "Open the desktop app to select a repository."` passes under **Local projects only**. `v see` shows both checkboxes disabled and no **Choose a project…** button.
- **Choose a checkout.** (native app) Choose **Choose a project…** and select the checkout root. The path to its `CLAUDE.local.md` appears, the button becomes **Change project…** and **Preview changes** stays disabled until a choice changes.
- **Preview.** (native app) Tick **Plan before editing** and choose **Preview changes**. The preview adds **Before editing files, show me a short plan and wait for my approval.** and hides your note. The file on disk is unchanged. **Cancel** returns to the choices.
- **Apply.** (native app) Preview again and choose **Apply to this project**. A **Done** page titled **Update Claude Code project instructions** lists the one changed file. On disk the marked block sits above your untouched note.
- **Revisit.** (native app) Choose the same checkout again. **Plan before editing** is ticked. Unticking every option and applying removes the block and keeps your note.
- **Undo.** (native app) Choose **Undo** on the **Done** page, or later **Review & undo** in [History](./activity.md) and then **Undo**. History opens and the file matches its earlier contents exactly.
- **Refuse a wrong folder.** (native app) Choose a folder that is not a checkout root. The error is **Choose the root of a Git repository.**
- **Proof.** Run `v proof project-setup/browser` on `#/project`. `.ui-shots/verify/project-setup/browser.png` and its snapshot show the notice and the disabled options.

## Gotchas

- The selection is cleared after each apply, successful or not. Choose the project again to make another change.
- The home folder, its parents, `~/.claude`, linked paths and linked or oversized (over 1 MB) `CLAUDE.local.md` files are refused. Linked worktrees with a `.git` file work.
- If the marked block was edited or moved away from the top of the file, the project is refused until you fix it. Edits made after the preview also stop the apply.
- nikothine does not add `CLAUDE.local.md` to Git ignore rules.
- While a remote machine is selected, the native app says **Switch to This Mac to choose a repository.**
