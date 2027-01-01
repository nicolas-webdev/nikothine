# Machines

The picker chooses which Mac or SSH host the window works on. **Manage machines**, under Sync, keeps the list of hosts this Mac manages, **Machine** shows readings for the selected one, and the inspector keeps them beside your work. Installs and updates are in [Updates](./updates.md), comparisons in [Compare](./compare.md).

## Sub-features

- `machines-pick` opens **Choose a machine** with This Mac, managed machines and up to eight recent connections.
- `machines-ssh` connects to a host over SSH so scans, repairs, skills and profiles follow it, and returns to This Mac.
- `machines-manage` adds a host to **Managed machines**, refuses bad or duplicate entries, and stops managing with Undo.
- `machines-readings` shows CPU, memory and home disk use in the sidebar and on `#/machine`.
- `machines-inspector` docks readings, instruction estimates and counts beside the work, or floats them in a dialog.

## How to get to it (user POV)

- Click the machine name at the top of the sidebar, in the toolbar when the sidebar is hidden, or in the inspector.
- Choose **Sync → Manage machines** (`#/machines`), search for **Manage machines**, or **Manage machines and installations…** in the picker.
- Click the CPU, Mem and Disk line at the foot of the sidebar (`#/machine`). **Switch machine…** and **Manage machines** are there. Search (⌘K) also offers **Machine details**.
- Choose **Show machine inspector** at the right end of the toolbar.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser`, `v doctor`, then `v open '#/machines'` with no managed machines saved.
- `(needs SSH)` steps need the native app and a disposable host with a known host key, passwordless key sign-in and nikothine installed.

- **Empty list.** `v expect "Add your first machine in three steps"` and `v expect "Checking and installing needs the Mac app."` **Add** is disabled.
- **Refuse bad input.** `v fill textbox "SSH alias or user@host" "ssh://lab"`, `v click button "Add"`: `Enter an alias from your SSH config`. Fill `me@lab` and `v fill textbox "Port" "70000"`, add again: `The port is a number from 1 to 65535`.
- **Add.** Fill **Port** with `2222`. The test command `ssh -o BatchMode=yes -p 2222 me@lab true` appears. `v click button "Add"`. The row `me@lab:2222` shows `Managed`, `Not checked yet` and disabled **Connect** and **Check**. `v open '#/machines'` keeps it. Adding it twice says `me@lab:2222 is already in the list.`
- **Picker.** `v click button "Switch machine,"` opens **Choose a machine**. This Mac and **Connect** are disabled and it says `Open the desktop app to connect over SSH.` `v click button "me@lab:2222"` fails with `SSH connections are available in the desktop app.` `v click button "Cancel"`.
- **Hidden sidebar.** `v click button "Hide the sidebar (⌘B)"`. The picker button moves to the toolbar. `v click button "Show the sidebar (⌘B)"` restores it.
- **Stop managing.** `v click button "Stop managing"` says `Stopped managing me@lab:2222`. `v click button "Undo"` brings the row back. Stop again and `v click button "Dismiss"`: `No other machines yet`. `v sums` never changes.
- **Readings.** `v click link "CPU"` opens **Machine** with the host name, `Local`, a read time, CPU in percent, and Memory and Disk in GiB. `v open '#/machine' --state error` shows `unknown` for each and `CPU, memory, disk unknown` in the sidebar.
- **Dock the inspector.** `v open '#/'`, `v click button "Show machine inspector"`. `v see aside` shows **Read before you type** (Claude Code 19, Codex 24, Grok Build 19), Skills 7, MCP servers 3, Sync with GitHub `Off` and readings. The readings leave the sidebar. `v click button "Hide machine inspector"` returns them.
- **Float the inspector.** `v go '#/repair'` (or `v browser set viewport 800 560`) and open the inspector. It is a dialog and `v browser press Escape` closes it. Reopen and `v click link "CPU"`: the dialog closes and **Machine** opens.
- **Connect.** `(needs SSH)` Enter the host under **SSH destination** and choose **Connect**. Home opens, the sidebar shows the host with `Connected over SSH` and `SSH`, and the inspector's GitHub sync says `Local only`. A failure stays in the picker and keeps the current machine. **Connect** on a managed row does the same.
- **Return.** `(needs SSH)` Choose **This Mac** (`Disconnect SSH`) in the picker. The host remains as `Recent connection` with a **Forget** button, and under **Recent connections** on Manage machines, where **Add** manages it.
- **Lost connection.** `(needs SSH)` Drop the connection. The window says `Disconnected from <host>` with **Reconnect** and **Return to this Mac**.
- **Proof.** `v proof machines/managed`, `v proof machines/picker` and `v proof machines/inspector` under `.ui-shots/verify/machines/`.

## Gotchas

- The **Machines** tab beside **Manage machines** is for checking and copying between machines. See [Compare](./compare.md).
- **Connect** on a managed row is disabled when a check found no nikothine there. Adding a machine changes nothing on it.
- Put the port in **Port**. `host:22` is refused.
- The managed list is kept by the app or browser, not the fixture, so `v seed` leaves it. `v open --reset` clears it.
- The browser reads resources when you open or return to the page, and says so. Only the native app refreshes them every ten seconds.
- The docked inspector is not remembered after a reload.
- SSH uses the first nikothine in `~/.local/bin`, `~/.cargo/bin`, `~/Applications`, `/Applications`, then `PATH`. An older one connects but answers newer actions with `That machine has an older nikothine.`
- A change cut off by SSH is never retried. Switching stops an agent working on a repair. Each launch starts on This Mac.
