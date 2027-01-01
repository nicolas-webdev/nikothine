# Menu bar

The Mac app keeps a status item in the macOS menu bar that counts open problems, switches skill profiles after a confirmation and reopens the window. Closing the window only hides it. The browser has no menu bar, so it can only check the same count and the same profile change inside the page.

## Sub-features

- `menu-bar-status` shows a mark in the icon and the number of open problems beside it, with the time of the last read in its menu.
- `menu-bar-actions` opens Problems from the problem line, rereads with **Read Again**, shows the window with **Open nikothine** and ends the app with **Quit nikothine**.
- `menu-bar-profile` lists profiles under **Switch skill profile** and applies **Use only these** on This Mac after confirmation.
- `menu-bar-update` offers **Check for updates…**, or **Update available…** when a newer commit was found. Both open Settings and check. See [Updates](./updates.md).
- `menu-bar-app-menu` gives the standard macOS menus, with About, the same update item and **Settings…** in the app menu, and help links in **Help**.
- `menu-bar-hide` hides the window on close and brings it back from the Dock or the menu bar item.
- `menu-bar-link` opens the window for a `nikothine://install` link and waits for review. See [Discover](./discover.md).

## How to get to it (user POV)

- Click the n-shaped icon in the macOS menu bar while the app runs.
- Use the app menu, **File**, **Edit**, **View**, **Window** and **Help** at the top left while the window is active.
- Close the window with its red button or ⌘W. Quit with ⌘Q or **Quit nikothine**.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser`, `v doctor`. Save `v sums` and run `v cli -- profile save Focus verify-off verify-solo`, then `v open '#/'`.
- `(native app)` steps need the separate verification build running on a fixture, past first run. The profile `Focus` is saved in that fixture.

- **Count in the browser.** `v see nav` shows `Activity , 3 open problems` and `Read at` with a time. Run `v cli -- fix trash --apply`, then `v click button "Read again (⌘R)"`. The count drops to 2. Take the id from `v cli -- undo`, run `v cli -- undo <id>` and check `v sums` matches.
- **Profile change in the browser.** `v go '#/profiles'`, `v click link "Focus"`, `v click button "Use only these…" --nth 1`. The preview is `Use only Focus in Claude Code and Grok Build` and `v sums` is unchanged. `v click button "Use only"` changes it. `v go '#/activity'`, `v click link "Review & undo" --nth 1`, `v click button "Undo"`. `v sums` matches again. See [Profiles](./profiles.md).
- **Settings key.** `v browser press Meta+,` opens `#/settings`. `(native app)` **nikothine → Settings…** does the same.
- **Status.** `(native app)` The icon shows a triangle and `3`. Its menu starts with `3 open problems` and a disabled `Read at <time>`. Choosing the problem line opens Problems.
- **Other marks.** `(native app)` A dot with no number means `No open problem`. A square means at least one problem blocks a skill. An empty icon means `Reading…`, `Your agents could not be read`, `Not everything could be read` or `SSH disconnected`.
- **Read again.** `(native app)` Fix `trash` with the CLI in that fixture. The count becomes 2 after **Read Again**, within five minutes, or when the window gets the focus again.
- **Switch profile.** `(native app)` Choose **Switch skill profile → Focus…**. A dialog headed `This Mac` lists skills going on and off per agent and the files touched. **Cancel** changes nothing. Choose it again and **Apply changes**. The files change and no success dialog appears. The bar at the bottom of the window offers **Undo**, as does [History](./activity.md).
- **Profile refusals.** `(native app)` Choosing **Focus…** again when it is already in effect says `No skill switches can change for this profile on this Mac.` **Manage profiles…** opens Profiles.
- **Close and reopen.** `(native app)` Open Skills and close the window. The icon stays. **Open nikothine** or a click in the Dock returns to Skills. **Quit nikothine** removes the icon.
- **App menu.** `(native app)` About shows the version and copyright. **Help** has **nikothine Documentation**, **nikothine Website**, **Changelog** and **Report an Issue…**, which open in the default browser. The update item matches the one in the status menu. **Edit** has the usual text commands and **View** has full screen.
- **Proof.** `v proof menu-bar/status` and `v proof menu-bar/profile-review` under `.ui-shots/verify/menu-bar/`. Save native screenshots beside them.

## Gotchas

- This Mac is read again every five minutes and when the window gets the focus after 30 seconds. It waits while a dialog is open, a field has focus or a change runs. Over SSH, changes made outside wait for **Read Again**.
- Ignored and kept-as-is problems and warnings only a skill's authors can solve are not counted, as in the sidebar badge.
- The status follows the selected machine. Over SSH the read line starts with the host and the profile submenu lists no profiles.
- Profiles without skills are left out. A profile saved from the CLI appears after **Read Again**.
- A long review is split into pages with **Next**. A rescan during review is harmless. If the affected switches changed, the review ends with `This Mac changed during review.` or `Could not switch profiles.` Skipped skills are listed in the dialog.
- The update item follows only the check for a newer commit of nikothine. It ignores managed machines and local builds.
- During first run the status stays `Reading…` and **Read Again** does nothing.
- **Edit → Undo** is for text. Undo changes in Activity → History.
- The verification build names its app menu after itself. The status menu still says `nikothine`.
