# Settings

Settings controls the look of the window, the commands that update coding agents, which files nikothine must leave alone, and proposals to a shared repository of rules and skills. Updates to nikothine itself are in [Updates](./updates.md).

## Sub-features

- `settings-appearance` sets the theme to **Follow macOS**, **Light** or **Dark**.
- `settings-tools` lists each agent's version, marks prerelease channels, and builds update or channel-switch commands.
- `settings-protection` reserves chosen settings and instruction files so that no nikothine change writes them.
- `settings-sync` says whether GitHub sync is on and opens [GitHub sync](./github-sync.md).
- `settings-shared` lists Markdown files in a GitHub repository, shows history, previews an edit and proposes it as a pull request.
- `settings-about` shows the app version and opens the website, documentation, changelog, issue form and license.

## How to get to it (user POV)

- Choose **Settings** at the bottom of the sidebar, or press ⌘,.
- Search for `Appearance`, `Command-line tools`, `Shared rules and skills` or `About` with [Search](./search.md).
- Open `#/settings`, `#/settings/appearance`, `#/settings/tools`, `#/settings/sync`, `#/settings/sources` or `#/settings/about`.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser`, `v open '#/' --reset`. Save `v sums`.
- Running commands in Terminal, the file protection controls and creating a pull request need the native app.

- **Open.** `v click link "Settings"`. Expect the heading `Settings` and the `Settings sections` links. `v browser press Meta+,` gets there too.
- **Theme.** `v click button "Dark"` shows `Always dark, whatever your Mac uses.` and survives `v open '#/settings'`. `v click button "Light"` shows `Always light, whatever your Mac uses.` Finish with `v click button "Follow macOS"`.
- **Tools.** `v click link "Command-line tools"` shows `2.1.0`, `claude update`, `codex update` and `grok update`. `v click checkbox "Include Codex"` leaves `Run in Terminal (2)`, disabled in the browser. `v click button "Copy commands"` says `Copied 2 commands. Paste them in Terminal.`
- **Channels.** `v select combobox "Update action" "Switch to stable"` clears every choice and shows `Managed in Claude Code`, `Unchanged` and `grok update --stable`. `v select combobox "Update action" "Switch to prerelease"`, `v click checkbox "Include Grok Build"`: `grok update --alpha` and `Run in Terminal (1)`. `v sums` is unchanged.
- **Run updates.** (native app) **Run in Terminal** runs the chosen commands in one window and says `Opened Terminal. When it finishes, press ⌘R to read the new versions.`
- **File protection.** (native app) Expand **File protection** under **Command-line tools**, tick a file such as `~/.grok/config.toml`, read the `Protect` summary and choose **Save protection**. Expect `File protection saved.` and `1 file protected`. The browser hides this control.
- **Protected write.** By hand, write `[".grok/config.toml"]` to `~/Library/Application Support/nikothine/protected-files.json`. `v cli -- fix trash --apply` exits 1 with `~/.grok/config.toml is protected.` `v sums` is unchanged. Delete that file afterwards.
- **Sync link.** `v click link "Sync is off"` opens `#/sync/github`.
- **Signed out.** `v open '#/settings/sources'`, `v fill textbox "GitHub repository" "team/agent_rules.v2"`, `v click button "List files"`. Expect `you are not signed in to GitHub.`
- **History.** `v github`, then `v click button "List files"`. `v select combobox "Source file" "team notes/AGENTS.md"`, `v click button "View history"`. Expect branch `trunk` and the commit `Update shared rules`.
- **Propose.** `v click button "Edit source"`, `v fill textbox "Edit source" "Use the updated shared rules."`, `v click button "Preview changes"`. The diff shows the removed and added line. `v click button "Create pull request"` says `Open pull requests from the desktop app.` (native app) It reports `Pull request opened.` with a link. `v sums` is unchanged.
- **Forget.** `v click button "Keep editing"`, `v click button "Discard edit"`, `v click button "Forget repository"`. After `v open '#/settings/sources'` the field is empty.
- **About.** `v open '#/settings/about'` shows `nikothine Version` and the buttons **Website**, **Documentation**, **Changelog**, **Report an issue** and **License**. They are disabled in the browser. (native app) Each opens its fixed page in the default browser, also while another machine is selected.
- **No agents.** `v open '#/settings' --state empty` still shows Settings with its sections.
- **Remote.** (needs SSH) With another machine selected, tools show only versions and `Update these tools from the app on that machine`, sync reads `Only from the app on that machine`, and file protection and shared rules are hidden.
- **Proof.** `v proof settings/dark`, `v proof settings/tools` and `v proof settings/shared-preview` write to `.ui-shots/verify/settings/`.

## Gotchas

- Only Grok Build and fx can switch channels here. Claude Code's channel stays in its own `/config`. nikothine cannot undo an agent update.
- Protection covers a fixed list of whole files, not single settings or skills. A repair on a protected file reads `Repair it elsewhere` and names the file. Undo and the agents themselves can still write.
- The **Shared rules and skills** link at the top of Settings opens the section and scrolls to it. The section is absent without `gh`.
- Shared files are `.md` and `.mdc` up to 512 KB on the default branch. Added lines that look like credentials are refused. In the stand-in GitHub only `team notes/AGENTS.md` has history.
- About links come from a fixed list in `src-tauri/src/about.rs`. The window sends only a name.
- Commit and pull request links open the real github.com, even with the stand-in.
