# Machines

Manage the agents on another Mac or a Linux machine over SSH, copy your setup to a new machine, and compare two machines side by side.

## Before you connect

- You need SSH access that works without a password prompt, with the host key already trusted. Try `ssh <host>` in Terminal once. nikothine uses your Mac's OpenSSH, including aliases, and never forwards your SSH agent.
- The other machine needs nikothine. The simplest way is to run the [installer](getting-started.md#install) there. You can also [install it from this Mac](#install-or-update-nikothine-on-a-machine).

Use the same version on both ends. An older helper connects but refuses newer actions.

## Connect

1. Click the machine name at the top of the sidebar. If the sidebar is hidden, it is in the toolbar.
2. Enter an alias, a host or `user@host`. Put a custom port in **Port**.
3. Choose **Connect**.

An **SSH** label marks the active machine. Scans, repairs, skills, profiles, instructions, usage and undo now apply to that account's home folder. Enter remote project paths as `~/project` or an absolute path.

To leave, choose **This Mac** in the same menu. Quitting the app also ends the connection, and nikothine always starts on this Mac.

### What is different over SSH

- Each machine keeps its own profiles, ignored problems and undo history.
- Finder and Terminal actions stay local. Copy a command or prompt and run it there.
- GitHub sync, gateway setup, adding MCP servers, file protection and Project setup are done on the machine itself.
- If the connection drops during a change, reconnect and check **Activity → History** before retrying. Changes are never retried automatically.

## Manage machines

**Sync → Manage machines** keeps a list of machines this Mac looks after. Add a host and choose **Check** to see what is installed. Adding changes nothing on the machine. **Connect** on a row switches to it.

Only managed machines are included in [monitoring](repair.md#monitor-in-the-background) and bulk updates. **Stop managing** removes a machine from the list and leaves its installation alone.

### Install or update nikothine on a machine

In **Manage machines**, check the machine and review the installation or update. **Review updates** covers every managed machine. From a terminal, `nikothine update <host>` installs right away.

- Another Mac receives the app in `~/Applications`. If that Mac has the other kind of chip, Apple silicon or Intel, a downloaded build fetches the matching app from the same signed release. With a build from source, run the [installer](getting-started.md#install) on that Mac instead.
- A Linux machine receives the matching helper in `~/.local/bin`. The downloaded app includes these helpers. See [other machines and Linux helpers](updates.md#other-machines-and-linux-helpers) for other cases.

The previous build is kept in `.nikothine-backups` beside the installation. **Preview rollback** restores it, even after an uninstall. Uninstalling removes only that build and keeps agent files, settings and history.

## Set up a machine

1. Open **Sync → Machines**.
2. Choose **Copy from** and **Set up (copy into)**.
3. Choose **Review missing items…**.
4. Uncheck what you do not want, preview and copy.
5. Follow the checklist for servers and sign-ins that need attention on the new machine.

The same tab can check all saved machines without copying anything, and search skills, instructions and servers across them. **Copy here…** and **Send there…** open a comparison in that direction.

## Compare two machines

1. Open **Sync → Compare**. The destination is the machine currently selected.
2. Choose the source and select **Compare**. **Swap** reverses the direction.
3. Filter by name or type, or turn on **Show matches**.
4. Choose the button on a row, such as **Copy to This Mac…**, review and choose **Apply change**.

To copy several missing skills and instruction files together, use the button that offers the missing items. A separate button groups MCP switch changes. Each batch has one **Undo** on the destination. Items that exist only on the destination stay in place, and a batch never replaces an existing item.

### What can be copied

| Item | Rules |
| --- | --- |
| Personal skills | The whole folder is compared, including executable flags. Replacing a folder replaces every file in it. Identical copies count as one. Copies that differ on one machine cannot be copied. **Partial match** means only `SKILL.md` could be compared |
| Personal instructions | Matched by path in the home folder. Project files, imports, links and installer-owned files are excluded |
| MCP servers | Matched by agent, name, target and state. Supported switches can be matched. Figma, Linear, Notion and Zapier can be added from built-in public addresses. Set up other servers in the agent |

Credentials, configured addresses, commands and profiles are never copied. Use [GitHub sync](sync.md#sync-macs-through-github) for profiles.

## Machine readings

Click the CPU, memory and disk line at the bottom of the sidebar for details about the selected machine. **Show machine inspector** at the right end of the toolbar keeps these readings beside your work. Press Esc to dismiss it. In a terminal, run `nikothine status`.
