# Search and shortcuts

The toolbar search finds agents, problems, skills, MCP servers, actions and screens, and hands any query on to Discover. Back, Forward and keyboard shortcuts move around the app from any screen.

## Sub-features

- `search-open` opens a list of quick actions and screens before you type.
- `search-hit` opens a matching agent, problem, skill or server.
- `search-screen` puts a screen first when the text matches or starts its name or a former name.
- `search-action` runs **Read again**, opens the shortcut list, or jumps to a task such as **Add a skill** or **Save snapshot**.
- `search-discover` offers to search [Discover](./discover.md) for skills or servers with the same words.
- `nav-history` goes back and forward through visited screens.
- `nav-keys` opens the five sidebar sections, reads again, hides the sidebar and lists every shortcut.

## How to get to it (user POV)

- Click **Search or do something…** in the toolbar, click the search icon at the top of the sidebar, or press ⌘K.
- Use **Back** and **Forward** at the left of the toolbar.
- Press `?` or click the keyboard icon in the toolbar for the shortcut list.

## Driving it with verify-nikothine

Preconditions:

- The browser UI is open on a fresh default fixture with `v open '#/'`. Save `v sums`.
- Below, "search" means `v fill combobox "Search skills" "<text>"`.

- **Open.** `v browser press Meta+k` opens **Actions and screens** with **Add a skill**, **Connect an MCP server**, **Read again** and the screens under **Go to**.
- **Skill.** Search `verify-notes`. `v browser press Enter` opens `#/skills/verify-notes`.
- **Server.** Search `fixture-docs`, then `v click option "fixture-docs"`. [MCP servers](./mcp.md) opens filtered to that server in Codex.
- **Agent.** Search `codex` and press Enter. The [Codex page](./agent-list.md) opens.
- **Screen.** Search `sync`. The first result is **Sync**. Enter opens [Sync](./sync.md). Search `repair` for **Problems** or `setups` for **Snapshots**.
- **Problem.** Search `out of sync`. The first result is `verify-drift is out of sync`. Enter opens it in [Problems](./repair.md).
- **Move.** Search `verify`. `v browser press ArrowDown` and Enter open the second result, `verify-broken`.
- **History.** `v click button "Back"` returns to the problem and `v click button "Forward"` to `verify-broken`. `v browser press 'Meta+['` and `v browser press 'Meta+]'` do the same.
- **Miss.** Search `zzqqxxjjvv`. Only `Search Discover for “zzqqxxjjvv”` and `Search MCP servers for “zzqqxxjjvv”` remain. Search `!` and it says `No matches for “!”.`
- **Escape.** `v browser press Escape` clears the query and closes the list. A second press leaves the field.
- **Action.** Search `hotkeys` and press Enter. The **Keyboard shortcuts** dialog opens. `v click button "Close"` shuts it.
- **Shortcuts.** `v browser press '?'` opens the same dialog. `v browser press Meta+3` does nothing while it is open. Escape closes it.
- **Go to.** `v browser press Meta+2` opens Agents, `Meta+1` Home and `Meta+,` [Settings](./settings.md). The full row is ⌘1 Home, ⌘2 Agents, ⌘3 Profiles, ⌘4 Sync, ⌘5 Activity.
- **Sidebar.** `v browser press Meta+b` hides it and puts **Show the sidebar (⌘B)** in the toolbar. Press again to restore it.
- **Read again.** Add a skill folder by hand under `~/.claude/skills` in the fixture. `v browser press Meta+r` or searching `refresh` and pressing Enter makes it appear on Skills without reloading the page.
- **Proof.** `v proof search/results` with results open and `v proof search/shortcuts` on the dialog, saved under `.ui-shots/verify/search/`. `v sums` is unchanged apart from files you added by hand.

## Gotchas

- Search changes no file. Actions open a screen or read again.
- ⌘5 and the **Activity** result open Problems while any are open, otherwise History. Search `history` to always reach History. Single tabs have no number key.
- Screens whose name matches or starts with the text come first. Then results come in fixed groups: agents, problems, skills, servers, actions, other screens. Each group shows at most six.
- Skills match by name only. Servers also match by address.
- Settings pages and Machine details appear only after you type. Skill maintenance is not in search.
- `?` does nothing in a text field, and Discover focuses its field on arrival. `/` focuses the filter on [Skills](./skills.md).
- In a regular browser window the browser may take ⌘1 to ⌘5 or ⌘, for itself.
- Profile switching from the menu bar is in [Menu bar](./menu-bar.md).
