# Profiles, server sets and snapshots

Group your tools for a kind of work. Skill profiles switch sets of skills, server sets switch groups of MCP servers, and snapshots combine both so you can restore a whole setup.

| Use | To |
| --- | --- |
| [Skill profile](#skill-profiles) | Turn a named group of skills on or off, or share the list |
| [Server set](#server-sets) | Switch several MCP servers together |
| [Snapshot](#snapshots) | Apply skills, servers and Library copies together, on one or more machines |

![The Profiles screen](../assets/screenshots/profiles.png)

## Skill profiles

A profile is a named list of skills. Saving, editing or deleting one never changes your agents.

### Create a profile

- **From what you use now.** Choose **Save current as Profile** on Home or in **Profiles → Skill profiles**. Each loaded skill appears once. Use the arrow beside the button to start from one agent.
- **By hand.** Choose **New profile** and pick skills one by one, by filter, or all that one agent or source has.

Adjust the name and selection, then choose **Save**.

### Apply a profile

1. Open the profile. Expand an agent to see which skills it loads, which are off and which it lacks.
2. Optionally narrow the change with **Choose agents**.
3. Choose **Turn on…**, **Turn off…** or **Use only these…**. The last one also turns off every skill outside the profile.
4. Review what changes and what stays, then confirm.

One **Undo** reverses the whole change. Profiles do not install missing skills, and they leave fx alone because fx has no skill switch.

### Switch from the menu bar

Choose **Switch skill profile** in the menu bar and pick a profile. After you confirm, it applies **Use only these** on this Mac.

### Compare and manage

**Matches current skills** marks a profile that holds exactly the skills loaded now. **Compare…** shows what two profiles share, or compares one with everything loaded now.

Use **Edit**, **Duplicate** or **Delete…** on a profile. You can undo a deletion until you leave Profiles or delete another profile.

### Share profiles

To export, choose **Share…** on a profile or **Export profiles…** in the list.

- The file holds profile names, skill names and where each skill comes from.
- Turn on **Include the files of your own skills** to attach them. Skills that may hold a secret, mention your home folder, contain hidden, linked or non-text files, or exceed 512 KB are left out, with the reason.
- On this Mac you can attach server sets.
- Open **Review setup text** before you save or copy it.

To import, choose **Import a setup…** and pick a file or paste the text.

- Importing turns nothing on or off and never replaces a skill you already have.
- New skills are added only if you ask, after you have seen their contents.
- Replacing an existing profile needs your approval and cannot be undone.
- Save attached server sets or leave them out before importing. Sets whose names are taken are skipped.

## Server sets

A server set remembers on and off choices for MCP servers that [support switching](mcp-servers.md#turn-a-server-on-or-off).

1. Open **Profiles → Server sets**.
2. Start from **Current switches** and choose **Save as…** to keep today's setup.
3. For another set, choose **On**, **Off** or **Skip** beside each server and save again. **Skip** leaves that switch alone.
4. To apply a set, select it and choose **Review changes…**. Uncheck anything to leave out this time, then apply.

One **Undo** restores all affected files. While a filter is active, the group buttons affect only visible rows, but the review includes every selected change.

Sets are stored on this Mac for each machine. They hold names, agents, switch states and fingerprints of each server's target, never credentials, commands or addresses. If a server's command or address changed, choose it again before applying. A set applies to the whole machine, not to one project.

### Share server sets

Choose **Share sets…** to export or import JSON. With [GitHub sync](sync.md#sync-macs-through-github) on, you can also upload or download one set: choose a direction, choose **Check GitHub** and review. This is manual and separate from automatic sync. Check names for private information before sharing.

## Snapshots

A snapshot records which skills and MCP servers are on, and which Library versions were assigned. It is not a backup of files, models or sign-ins.

### Save a snapshot

Open **Profiles → Snapshots**, choose the agents and **Save snapshot…**, and name it. Saved snapshots appear under **Skill switches**.

### Apply a setup

1. Under **Skill switches**, pick a snapshot, **Match** an agent to copy its switches to the others, or a profile to turn its skills on.
2. Optionally add a server set and Library assignments.
3. Choose agents and machines. From this Mac you can include saved SSH machines.
4. Choose **Review changes** and check the files, switches and skipped items for each machine.
5. Apply.

Each machine gets one verified change with one **Undo**. If one fails, later machines are skipped and earlier ones keep their changes. To undo on another machine, switch to it and open **Activity → History**.

Snapshots only switch what is installed. Missing skills and servers are skipped, as are differences you [kept as is](sync.md#keep-a-difference) and Library copies with local edits. If a Library version changed or was removed after saving, that assignment is skipped and the switches still apply. Bring missing files over with [Machines](machines.md#set-up-a-machine) first.

## Project setup

Project setup adds fixed instructions for Claude Code to one local Git checkout.

1. Open **Profiles → Snapshots → Project setup** and choose the root of the repository.
2. Turn on **Plan before editing**, **Check the changes**, or both.
3. Choose **Preview changes**, then **Apply to this project**.

The text goes in a marked block at the top of `CLAUDE.local.md`. The rest of the file is untouched. Add that file to your Git ignore rules yourself if you do not want to commit it.

## From the terminal

```sh
nikothine profile save Focus review testing --about "Deep work"
nikothine profile only Focus claude codex --apply
nikothine export Focus --files -o focus.json
nikothine import focus.json --files --apply
```

The CLI ignores attached server sets. See the [command-line reference](cli.md#profiles).
