# Design

How the nikothine desktop app looks and behaves, what each screen is for, and what to check before changing the interface.

## Purpose

People open nikothine to answer one question: which skills, instructions and servers does each agent on this machine really have, and what is broken? Then they repair it, add something, or bring agents and machines in line. It is a tool, so data comes before decoration.

The layout has to hold several agents and hundreds of skills, with the reasons a skill is off or limited, use counts, and the instruction files of each agent. Every number comes from `nikothine-core`.

## Principles

- **Objects instead of boxes.** A skill, a server, an agent and a machine each look like a thing you can pick up, and the same thing looks the same on every screen.
- **Layout.** The sidebar lies on the window itself, and the work lies on sheets set into it. The chosen item is lifted. One problem is split into panes.
- **Facts and actions.** Facts stand in raised panels with rules between them. The buttons of a repair stand in a box at the bottom.
- **Navigation.** Back, forward and one search field are at the top of every screen. Alternative views of one screen are a segmented switch.

## Visual rules

- **Tiles.** `identity.ts` draws a picture from a name, so it never needs the network and never changes. A skill is a light tile with a glyph, or letters when its name says nothing. Recognized services, coding apps and collections use bundled logos on fixed-size tiles. Profiles and unrecognized names keep their initials. An agent is its logo as an app icon. This Mac is black, and anything elsewhere is gray. Names that start with the same word share a colour. Red, amber and orange are never used for a name, because they mean trouble.
- **Depth.** Three planes, told apart by tone: the sidebar, the sheet, and panels that lie on it with a soft shadow. A panel has no border. Only a panel that opens something rises under the pointer, by 1px. A box inside a box is a flat gray field.
- **Ground.** Warm neutral grays, light and dark.
- **Type.** The system face for everything. Home 32 bold, a screen 28 bold, a section 17 semibold, a thing 15 semibold, an explanation 13, a fact beside something 12. One line says what a screen is for, and its count stands beside the title. The toolbar repeats the title only after you scroll past it. Use the monospaced face only for skill names in a pane, commands and changed lines.
- **Colour.** Red means proven broken, amber means limited, green means fine. The main button and links use the doorway green. The chosen sidebar row has a neutral raised surface.
- **Marks.** Each state has its own shape as well as its own colour: a dot for loaded, a triangle for limited, a square for blocked, a ring for off, and a small point where the agent has no such skill. On the map a loaded skill is a short bar, so that a full group reads as a block.
- **Shape.** 8px for controls and 14px for sheets, panels and the inspector. The corners of a tile grow with its size. A screen has one green button.
- **Motion.** The feedback of a control, and a small reward for something you achieved. A check draws itself when you repair a problem or copy a prompt. When a scan shows that the last problem is gone, the marks of the app fly up once as confetti. Ignoring the last problem brings none, because nothing was repaired. Nothing moves by itself, nothing delays a click, and with Reduce Motion on nothing moves at all.

### Palette

| Role | Value |
| --- | --- |
| Brand gradient | `#2fc184` to `#0c7a4a` |
| Action | `#1a7a51` |
| Ink | `#17191a` |
| Ground | `#fafaf9` |

The app's own tokens for light and dark are in `apps/desktop/src/styles.css`.

### Icon and menu bar

The icon is a doorway in the shape of a lowercase n, white on green, with the mark for "loaded" in it. The drawings are in `assets/`, and `assets/brand/` holds the logo and its exports.

In the menu bar the mark is the state of the selected machine: a dot when nothing is wrong, a triangle when something is limited, a square when something is blocked, and no mark when it is not known. The number beside it counts the open problems, the same number as in the window. It is read again every five minutes and when the window gets the focus. **Switch skill profile** reviews a profile in a native dialog. The menu bar item and the app menu show **Update available…** when a newer build is known; choosing it opens Settings. Closing the window leaves the menu bar item, and Quit ends both.

### Third-party logos

The logos in `apps/desktop/src/logos/` are trademarks of their owners and stand only for the agent, app or service they name. fx has no bundled logo, so its name is set in type. See [third-party notices](../THIRD_PARTY_NOTICES.md) for sources and licenses.

## Writing

- Write the name in lowercase: nikothine.
- Use plain words and short sentences. Say what a button does on the button.
- No em dashes and no hype. Do not promise what nikothine cannot check.

## Screens

- **Sidebar.** Five destinations: Home, Agents, Profiles, Sync and Activity, with Settings at the foot. Agents holds Overview, Skills, MCP servers, Shared connectors, Instructions and Discover. Profiles holds Skill profiles, Server sets and Snapshots, including Project setup. Sync holds Between agents, GitHub, Machines, Compare, Library and Manage machines. Activity holds Problems, History and Monitoring, and opens on Problems while any are open. The tabs of the open destination stand in one bar under the toolbar and stay put while the page scrolls. A detail page keeps its tab. Only two counts show: open problems on Activity and waiting GitHub items on Sync. `nav.ts` defines the map, and older addresses keep working. The whole sidebar can be hidden.
- **Search.** ⌘K finds screens, skills, servers, problems, agents and actions. A screen whose name, or an alias, matches or starts with the text comes first, and its last rows look for the same words on Discover. Arrow keys and Return open one. ⌘1 to ⌘5 open the five destinations, ⌘[ and ⌘] go back and forward, and `?` lists the keys. No key acts while a dialog is open.
- **First run.** One card shows the agents found by a read-only scan and asks where to start. Skip goes to Home.
- **Home.** The title states the status, such as "3 problems to fix", "2 problems to look at" when none has a known repair, or "Everything looks good". Warnings that only a skill's authors can solve are not counted anywhere: not here, on agent cards and pages, in Problems, in the badges or in the menu bar. When only they remain, a quiet link leads to them. One main button leads to the next step: the problems, else waiting GitHub changes, else kept differences that changed. With nothing urgent there is no button, and its row keeps its height. Then come at most three problems, a card for each agent with its loaded skills, open problems and estimated instruction tokens, and one quiet row of common tasks: Add a skill, Connect an MCP server and Save current as Profile.
- **Discover.** One field searches skills.sh or the official MCP registry, and also takes what documentation tells you to copy: `owner/repository`, a link, an install command or MCP JSON. Nothing is sent before you search. A skill is read from GitHub at one commit, checked for risky text and shown in full before you choose agents. A server shows its whole address or command. One that needs a key is never added; you copy its setup with gaps instead. Each addition has one preview and one undo for all chosen agents. **Copy install link** shares that exact revision. nikothine remembers the repository of an installed skill.
- **MCP servers.** One row for each server, and each agent in its own column: in colour when it has the server, faded when it is off there, and a dash when it is not listed. An open row shows where each agent has it from, a switch where the settings allow one, and **Test connection** where access can be checked. Elsewhere it says why not. It adds the server to other agents after a preview, or offers that agent's own command. A server that needs a key of yours has no such button, and only the names of its keys are shown. Copy setup is offered only for a plain address or a package without values, because any other argument can be a password.
- **Shared connectors.** Before connecting, it offers **Zapier MCP** and **Your own gateway** as equal choices. The gateway choice shows self-hosting and the one-click deploy side by side, above the field for its address. It connects this Mac to your own gateway, lists its connectors and what each agent may use, and adds the gateway to agents after a preview. **Open dashboard** opens it in the browser, signed in when an owner key is saved. Connectors and approvals are managed in the gateway's dashboard.
- **Fix with an agent.** Problems has one button for everything that is open, and each problem without a repair has its own. It opens a session with the agent you chose in a terminal, with the prompt already sent. "Copy prompt" beside it is for any other place. The prompt asks for one plan and one yes. The agent keeps its own settings, so nikothine says what the agent is told and never promises what it does.
- **Problems.** It opens on all problems, with the shared prompt, flagged plugins and a separate group of warnings for skill authors below them, filtered by agent, by whether a repair exists, or by text. One problem shows why it matters, what to check first, which lines change and which agents it touches. The pane beside it holds each skill or file with what was found there, the line, and a way to it in Finder. A second pane with the tokens stands there only when the problem is about instructions or tokens. All problems, Previous and Next stay above it. The main button never moves, and Undo takes the place of Apply. When nikothine has no repair, you choose an agent and the main button asks it. The bottom box then counts the seconds and offers Stop, and you can look at other problems meanwhile. The proposal takes the place of the choice: a summary, the lines that change, commands with a button that opens a terminal, what only you can do, and what nikothine left out. Copy prompt stays beside it, for an agent in a session of its own. Earlier repairs and your own changes are in History. The bar at the bottom offers Undo right after a change, on every screen.
- **Ignored problems.** They are in their own group under the open ones and are not counted. One comes back when it touches another skill or agent, or when it starts to block. Differences you kept as they are have a group of their own.
- **History.** One timeline of nikothine's changes, failed or skipped work with its reason, and differences seen between scans. A change opens its receipt, with Undo.
- **Skills.** A list, a table of agents and a map over the same filters. It opens on the list, and then on the view you used last. One filter is where a skill came from: a repository, a marketplace, an agent, an account, or added by hand. The map puts shared user skills first, separated from agent-specific built-ins and plugins, keeps non-applicable agent-only cells quiet, and marks invoke-only skills skipped by design in agents that ignore `disable-model-invocation`. Pointing at a mark gives its reason, without drawing the rest of the screen again. A safety check marks skills with risky text. It never says that a skill is safe. The table has the facts of the map for the keyboard and for screen readers, and each of its marks is a switch. Maintenance lists new versions, possible overlap and rarely used skills.
- **One skill.** The verdict of each agent with the reason and a switch, or Add where the agent does not have it. Then every place the skill is in, with where it came from, how nikothine knows that, and what you may do there, and the differences between two copies. When you have two copies, each has "Use everywhere". Copy, move, delete and sync open a dialog that shows what changes on disk and which other agents gain or lose the skill. Where something cannot be done, the reason stands in its place. A broken link offers nothing to give or share. A skill with a known repository is shared by its install command, any other in a profile.
- **Profiles.** Save current as Profile starts with the union of loaded skill names, or one agent’s loaded skills. Saving leaves the switches alone. Each row shows how many of its skills each agent loads. A profile has three buttons for each agent and for all of them: turn on, turn off, use only these. Each opens a dialog with what changes and what stays as it is. The editor adds skills one at a time, by a filter, or all that one agent loads or one source has. Export says which files go in and which stay out, and why. Import shows what is new, what is missing and what was refused, and the text of each new skill.
- **Server sets.** Named choices of MCP switches. Review shows every change, and one Undo takes them back. Sets can be shared or attached to exported profiles.
- **Snapshots.** Save which skills and servers are on, or match one agent, and apply that to this Mac and other machines after one review per machine. A snapshot is not a backup of files. Project setup, reached from here, gives Claude Code instructions for one checkout.
- **Instructions.** What each agent reads, in order, for every project or for one folder, with an optional token budget for each agent.
- **Settings.** Jump links lead to each section. App updates at the top check for a newer build of nikothine. Below that, local builds show whether This Mac's app, CLI and Linux helpers and managed machines can update, with an always-visible **Update all instances** button that opens the same review as Manage machines. Then come the theme, command-line tools with file protection, a row that leads to GitHub sync, Shared rules and skills for proposing changes to a team repository, and About with the version and links to the docs, issue reporting and the license.
- **Sync.** Between agents names the agents where each skill or server is on, off, missing, excluded or unknown. Show matching items on request. One line gives the state of each way. Machines starts a comparison in the chosen direction. GitHub sync shows this Mac and GitHub with one arrow each way. An arrow is solid and green, with a number, only when something goes that way, and otherwise dashed with "Nothing to upload". The button under it says which way it goes, and each step lists its files. Where both sides changed, each choice says what it replaces. What the last sync moved stays readable. A table says what each way takes along, because only names of MCP servers go through GitHub. The sidebar shows how many things wait.
- **Agents.** All of them in one list. Each has its own page, with its version, its problems, its folders in reading order, and how many skills load from each, its servers, and what other agents could give it. The list also holds a read-only comparison of agents and the coding apps that host them.
- **Library.** View the copy saved on this Mac and compare each assigned agent’s copy. Assignment tracks differences. Only a confirmed preview installs or updates files. Protected rows explain who manages the files. New versions on GitHub can be reviewed together.
- **Machines.** The tab is Manage machines. Managed SSH destinations sit apart from recent connections, and each row offers Connect. **Update this Mac** covers only local parts. Update This Mac's app, CLI and Linux helpers and managed hosts from available local builds, with a preview that lists every part before you confirm. Check builds and install, update, roll back or uninstall on a managed host.
- **Monitoring.** One status shows whether checks are on. Aligned rows explain file watching, checks on other machines and notifications. Approve one previewed automatic repair, or revoke it.
- **Compare.** After an SSH connection, compare two machines and preview one copy, or several missing items, onto the destination. Identical copies of a skill count as one. Guided setup adds a checklist of what is missing and which sign-ins to check. A search covers the inventories of all saved machines.

## Working on another machine

Keep the same type, marks, sheets and keyboard navigation. The question before any change is "Which machine am I about to change?"

- The machine name stays above the sidebar list. It opens the picker for this Mac, a managed or recent SSH destination, or a new connection. When the sidebar is hidden, keep the machine control in the toolbar.
- One line with CPU, memory and disk stays at the foot of the sidebar until the inspector docks. Opening the meters shows the host, the home volume and the exact figures.
- The rightmost toolbar button opens the inspector. In Problems or below 1010px it floats over the work so the evidence stays in place. The machine selector and close button stay above the scrolling contents.
- The MCP list shows which file declares each server and which settings can be changed.
- The agent list and History always belong to the machine on screen.
- Keep the same controls at 800 × 560, with every tab in one row. The app has no phone layout.
- Check a failed connection, a lost connection, missing measurements, empty agent folders and a change followed by undo.
- Never claim that a server is online on the strength of a settings file, or that a cached reading is live.

## States

Cover loading, nothing found, failed, no match for a filter, nothing wrong, and unknown. Unknown is written as "unknown" and never as 0. That includes use counts of an agent with no recorded use at all. A total is "at least" a number when an agent that loads the skill cannot be counted. In development, `?state=loading`, `?state=empty` and `?state=error` open the first three.

## Done when

- The totals equal those of `nikothine scan --json`.
- Light and dark both hold at 1120 × 740 and at the smallest window, 800 × 560.
- Everything can be reached with the keyboard, and no state depends on colour alone.
- Real data is on screen within 1.5 seconds of launch.

See [architecture](architecture.md) for how the app is built.
