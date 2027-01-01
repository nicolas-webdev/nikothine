# Sync

Keep the same setup across agents and Macs. Compare agents on one machine, sync between Macs through a private GitHub repository, or keep master copies in the Library.

![GitHub sync listing changes to upload and download](../assets/screenshots/sync.png)

## Choose a way to sync

| What | Between agents | GitHub | [Machines over SSH](machines.md#set-up-a-machine) |
| --- | --- | --- | --- |
| Your skills | A link or a copy | Both ways, optional | One way, you pick each item |
| MCP servers | Address or command, never keys | Names and switch states only | A few public servers, and on or off |
| Instructions | Through the Library | Both ways, optional | One way, you pick each item |
| Profiles and ignored problems | Already shared by all agents | Both ways, always | Not copied |
| Keys and sign-ins | Never | Never | Never |

## Sync between agents

**Sync → Between agents** lists skills and MCP servers that are on, off, missing or different across your agents.

1. Filter to one agent if you like.
2. Choose **Review copy…** on a skill, pick **Link** or **Copy**, and confirm. For a server without credentials, preview its setup.
3. For instructions, open the **Instructions** list and continue in the [Library](#library).

To apply all of one agent's switches at once, use [Snapshots](profiles.md#apply-a-setup).

### Keep a difference

Choose **Keep as is** for a difference you want. It stays out of the list and out of repairs for out-of-sync copies. It comes back if an agent joins, a switch changes, a server's target changes, or copies that differed change again. **Review again** brings it back yourself.

Kept differences belong to one machine and are not synced. The CLI on the same Mac respects kept skills. **Use everywhere…** on a skill page can still override one after a warning.

## Sync Macs through GitHub

GitHub sync stores your setup in a private repository named `nikothine-settings` in your own account. nikothine uses the [GitHub CLI](https://cli.github.com) and never holds your GitHub token.

### Turn it on

1. Install `gh`, for example with `brew install gh`.
2. Open **Sync → GitHub** and choose **Sign in with GitHub**, or run `gh auth login` in Terminal.
3. Choose what to include:
   - **My skills** (on by default): skills you wrote. Skills from agents, plugins, installers and other repositories stay out.
   - **Personal instructions** (off): your global instruction files. You review the text before it leaves.
   - **A list of this Mac's MCP servers** (off): names, agents and on or off, upload only.
4. Choose **Turn on sync**. This creates the repository if needed.
5. Review **Upload** and **Download**, then confirm. Nothing moves before that.
6. Repeat on your other Macs.

> [!WARNING]
> nikothine leaves out files that look like they contain credentials, but it can miss a secret written in plain prose. Check the preview.

### What syncs automatically

While the app runs, it checks after each scan. These move without a click:

- New and edited profiles and ignored problems.
- Uploads of edits to a skill that is already on GitHub.

Everything else waits for you: the first sync, new skills, instructions, the MCP list, deletions, conflicts, every file change on this Mac, and a version you brought back by undoing a download. While one item waits, the rest waits too.

A skill whose copies on this Mac differ is left out until they match. New skills from GitHub land in `~/.agents/skills`.

### Resolve a conflict

When both sides changed the same item, look at the changed files or profile members and choose **Keep this Mac’s** or **Keep GitHub’s**. **Skip** leaves both alone. Your choice only prepares a preview. Confirm to replace the other version.

### Restore an earlier version

Under **Versions on GitHub**, choose **Go back to this** and then **Restore this version**. The old version becomes the newest on GitHub. Profiles and ignored problems can apply right away, and changed files wait for review.

### Compare MCP lists

With the MCP list on, **Sync → GitHub** shows the lists saved by your other Macs. You can review and match local switches. The list has no addresses or accounts, so check that the server here is really the same one. It never installs servers.

### Turn it off

**Turn off sync** stops syncing on this Mac. The repository stays on GitHub until you delete it there. GitHub sync runs only in the app on the Mac itself, never over SSH.

## Library

The Library keeps master copies of skills and one set of shared instructions on this Mac. You decide which agents on which machines should have them.

### Add a master copy

Open **Sync → Library** and choose one:

- **Write a skill** or **Write shared instructions**.
- **Import from this Mac**. Skills with differing copies or owned by an installer or plugin are not offered.
- **Import from GitHub…** with `owner/repository` and the folder that holds `SKILL.md`. Public repositories need no sign-in.

Review the files, including executable scripts, and save.

### Give it to an agent

1. Select the source, then a machine under **Agent copies on**.
2. Choose **Assign** for an agent. This only records your intent. **Exclude…** records a dated exception instead.
3. Make sure that machine is selected in the sidebar.
4. Choose **Preview install…** or the update preview and confirm. **Preview assigned copies…** lists all pending copies, and you confirm each one.

If an installed copy has **Local edits**, nikothine will not replace it. Import the edited copy separately or keep it as an exception. Other agents may pick up the same file through their own loading rules.

### Update from GitHub

Choose **Check for updates**, then review one update or several. Saving updates the master on this Mac. Each installed copy still needs its own confirmation. Editing a GitHub source in the Library detaches it from GitHub.

The Library, assignments and exceptions stay on this Mac. **Remove from Library** cannot be undone and leaves installed copies in place.

## Propose a change to shared rules

If your team keeps rules or skills in a private GitHub repository, you can propose edits as a pull request. Sign in with `gh`. GitHub sync can stay off.

1. Open **Settings** and expand **Shared rules and skills**.
2. Enter `owner/repository` and choose **List files**.
3. Pick a `.md` or `.mdc` file on the default branch and choose **View history**.
4. Choose **Edit source**, then **Preview changes**.
5. Check the destination and diff, then choose **Create pull request**. You need permission to push a branch.

Installed copies are not touched. Use your usual install process after the merge. **Forget repository** clears the saved name.
