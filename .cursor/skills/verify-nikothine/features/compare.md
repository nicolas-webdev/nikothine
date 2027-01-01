# Compare

Compare machines reads two machines over SSH and copies skills, instructions and supported MCP settings one way, after a preview. **Sync → Machines** is the hub for the same machines: check them all, keep summaries, search them and set up a new machine from a reference.

## Sub-features

- `compare-run` compares a **Copy from** machine with the current one and filters the differences.
- `compare-copy` previews and applies one copy, public server or switch, with Undo.
- `compare-batch` copies several missing files and folders with one Undo.
- `compare-switches` matches several MCP switches that share agent, name and target.
- `compare-swap` reverses the direction by switching the window to the other machine.
- `compare-check-all` checks every saved machine from the Machines tab without copying.
- `compare-summaries` keeps each check's counts and age across restarts and marks them stale.
- `compare-fleet` searches skills, instruction files and MCP servers across all saved machines.
- `compare-setup` copies from one chosen machine into another and guides through missing items and sign-ins.

## How to get to it (user POV)

- Choose **Sync** in the sidebar, then the **Compare** tab. Also **Compare machines** on the Machine screen or in search, or `#/compare`.
- Choose **Sync → Machines** (`#/sync/machines`), or search for **Sync between machines**.
- Choose **Copy files between machines…** in [Snapshots](./setups.md).
- Choose **All machines** in [Skills](./skills.md) for the fleet search limited to skills.

## Driving it with verify-nikothine

Preconditions:

- Default fixture from `v seed` and the browser UI running.
- Steps marked (needs SSH) need the Mac app and at least one disposable SSH machine with a current nikothine, saved in [Machines](./machines.md). Use a disposable account on both ends for writes. An offline second machine helps.

- **Open.** `v open '#/compare'`. The heading is `Compare machines` and the browser shows `Compare machines in the Mac app`. `v click button "Manage machines"` opens `#/machines`.
- **Machines tab in the browser.** `v click link "Machines" --in '[data-section-tabs]'`. Expect `No saved machines` and `This needs the Mac app`.
- **No saved machine.** (native app) The Machines tab says `No other machine yet` and Compare says `Connect a second machine`, both with **Connect over SSH**.
- **Check all.** (needs SSH) In the Machines tab each row says `Not checked`. Choose **Check all 2** (**Check machine** for one). Rows show counts such as `13 differences · 1 unverified · Just now`, `Items matched`, or `Couldn’t compare` for an offline machine. **Stop checking** cancels. No files change.
- **Saved summaries.** (needs SSH) Quit and reopen the app. The rows and the status line (`Machines: 2 to review`) remain. Add a skill on this Mac and rescan: the row says `Stale · Setup changed`. After 24 hours it says `Stale`.
- **Compare.** (needs SSH) **Copy here…** opens a comparison at once. From the **Compare** tab, pick **Copy from** and choose **Compare**. Use **Item type**, **Filter comparison** and **Show matches**. The status reads `N items shown · N matching`.
- **Copy one.** (needs SSH) Choose **Copy to This Mac…**, check the paths and that nothing changed, then **Apply change**. The file exists. **Undo** removes it.
- **Copy several.** (needs SSH) Choose **Choose N missing items…**, adjust the selection, **Preview N items**, then **Copy N items**. One **Undo** removes them all. Repeat and edit a source file before copying: `Nothing was changed: source changed, compare again.`
- **Switches.** (needs SSH) With the same server switched differently, **Review N MCP switches…** then **Apply N changes** matches them. A single switch reads **Enable on This Mac…** or **Disable on This Mac…**. **Undo** restores them. A `Different target` row offers no action.
- **Reverse.** (needs SSH) **Swap**, **Copy the other way…** or **Send there…** switches the window to the other machine and compares in reverse.
- **Fleet search.** (needs SSH) **Search all machines** shows one column per machine. Type in **Search machine inventories** and pick an **Inventory type**. An offline column says `Unavailable` with `Unknown` cells. **Refresh** rereads, **Close search** hides it.
- **Guided setup.** (needs SSH) Under **Set up a machine from another** in the Machines tab, pick **Copy from** and **Set up (copy into)**. The line below states `Copies go from … to …`. Choose **Review missing items…**. `Set up This Mac` counts missing items to preview, public servers to add and manual ones. Copy from the list. **Check sign-ins on This Mac** lists servers, and **Review access** opens [MCP servers](./mcp.md). **See all differences** widens the list and **Swap** reverses it. Choosing another machine to copy into switches the window there first.
- **Older helper.** (needs SSH) With an older nikothine on one side, single copies remain and a link names the machine to update.
- **Proof.** `v proof compare/open` and `v proof compare/machines` write to `.ui-shots/verify/compare/`.

## Gotchas

- The destination is always the machine the window shows. Guided setup and **Swap** switch to it for you.
- Saved summaries hold only counts. Changes on the other machine do not mark them stale. Changes here do, from whichever side the summary was recorded.
- Fleet search reads every machine again when opened. It does not reuse or update saved summaries.
- Identical separate copies of a skill count as one, and replacing them updates all of them. Copies that differ show `Unknown` and cannot be copied.
- New skills land in `~/.agents/skills` when an agent there reads it, otherwise in an agent's own folder. Items only on the destination stay. Keys, sign-ins and profiles never move. For profiles use [GitHub sync](./github-sync.md).
- An incomplete scan on either side disables copying.
- Leaving the Machines tab stops a running check.
