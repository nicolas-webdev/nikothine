# Server sets

Server sets saves named groups of MCP on and off choices, applies several switches as one reviewed change, and moves sets between machines as JSON or through GitHub.

## Sub-features

- `sets-save` saves, renames, updates and deletes a set without touching agent settings.
- `sets-apply` reviews the changed switches and applies them with one Undo.
- `sets-stale` skips a saved switch whose server changed or disappeared.
- `sets-share` exports and imports a set as JSON.
- `sets-github` uploads a set to, or downloads one from, the private GitHub sync repository.
- `sets-attach` carries sets inside a shared profile export.

## How to get to it (user POV)

- Choose **Profiles** in the sidebar, then the **Server sets** tab, or open `#/mcp/sets`.
- Choose **Server sets** on [MCP servers](./mcp.md), search for **Server sets**, or follow the link at the bottom of [Profiles](./profiles.md).
- Saved sets also appear under **MCP server switches** in [Snapshots](./setups.md).

## Driving it with verify-nikothine

Preconditions:

- Default seed, browser launched, no saved sets. Record `v sums` first.
- GitHub transfer needs the native app on this Mac with [GitHub sync](./github-sync.md) connected.
- For the profile steps, run `v cli -- profile save Work verify-notes` before opening the browser.

- **Open.** `v open '#/profiles'`, `v click link "Server sets" --in '[data-section-tabs]'`. Expect `3 switches in set · 0 changes`. `fixture-keyed` has no controls, only a reason.
- **Draft.** `v select combobox "Set shown switches in Codex" "All off"`, then `v click button "On" --in '[aria-label="linear in Grok Build"]'`. Expect `3 changes`. **Share sets…** is disabled while the draft is unsaved. `v fill searchbox "Filter switches" "grok"` adds `across all rows`.
- **Save.** `v click button "Save as"`. `v fill textbox "Set name" "a:b"` is refused with `Leave out \ / : = ? @ and control characters, so that the set can be shared.` `v fill textbox "Set name" "Focus"`, `v click button "Save set"`. Expect `Set saved here. No switches changed.` and unchanged `v sums`.
- **Reload and rename.** `v open '#/mcp/sets'`, `v select combobox "Start from" "Focus"`. `v click button "Rename"`, `v fill textbox "Set name" "Deep work"`, `v click button "Rename set"`.
- **Apply.** `v click button "Review changes"`. `v click checkbox "fixture-docs in Codex"` turns **Apply 3 changes** into **Apply 2 changes**. `v sums` is unchanged. `v click button "Apply 2 changes"`; expect `1 change` left and two changed files. `v cli -- undo` lists one entry. `v click button "Undo"`; `v sums` matches and `3 changes` returns.
- **Export.** `v click button "Share sets"`. **Exported JSON** holds names, switches and fingerprints, no addresses. `v click button "Copy JSON"` shows `Set copied.`
- **Import.** `v click button "Share sets"`, `v select combobox "Share method" "Import JSON"`. `v fill textbox "Server set JSON" "nope"` shows `Paste a valid server set export up to 1 MB.` Fill it with the exported JSON, changing `on` for Grok Build's `linear` and the `identity` of Codex's `linear` to 64 zeros. Expect `Replace “Deep work” on this Mac`, `Target fingerprint changed.` and `Skipped here`. `v click button "Replace saved set"`; expect `Set imported.` and `1 saved switch unavailable`. `v sums` is unchanged.
- **Discard.** `v click button "Forget switch"` turns **Rename…** into **Update…**. `v select combobox "Start from" "Current switches"`, then `v click button "Discard choices"`.
- **Changed server.** By hand, change `mcp.example.com` to `mcp.example.org` in `~/.codex/config.toml`. Load the set and `v click button "Read again"`. `fixture-docs` reads `The server changed.` `v click button "Off" --in '[aria-label="fixture-docs in Codex"]'` clears that warning. `v click button "Reset"`, restore the file and `v click button "Read again"`.
- **GitHub (native app).** Choose **Upload to GitHub**, **Check GitHub**, then **Upload set**. On another Mac choose **Download from GitHub**, **Check GitHub**, **Save set**. Without a connection the dialog links **Connect GitHub sync first**. In the browser and over SSH both options are disabled.
- **Attach to a profile.** `v go '#/profiles'`, `v click button "Export profile"`, `v click checkbox "Deep work"`, `v click button "Copy as text"`, `v click button "Close"`.
- **Delete.** `v go '#/mcp/sets'`, load the set, `v click button "Delete set"` twice. Expect `Set deleted. No switches changed.`
- **Import from a profile.** `v go '#/profiles'`, `v click button "Import a setup"`, paste into `textbox "Or paste the text"`, `v click button "Read the text"`. Expect `3 matching switches of 3` and `Save or leave out 1 attached server set first.` `v click button "Save 1 new set"` shows `Saved. Review switches later under Profiles → Server sets.`
- **Proof.** `v proof server-sets/review` and `v proof server-sets/import` write to `.ui-shots/verify/server-sets/`.

## Gotchas

- Saving, importing or deleting a set never switches a server, and an import never installs one.
- Sets live in the app on this Mac, per selected machine. The screen reopens on **Current switches**.
- `Skip` leaves a switch alone. Servers added after saving are not part of the set.
- Read-only entries, including all Claude Code servers, cannot join a set.
- New names cannot contain `\ / : = ? @`. A set saved earlier under such a name still loads and updates, but cannot be shared. An import replaces a set of the same name; a profile import keeps the existing one.
- The same review dialog serves [Compare](./compare.md) and GitHub sync. A rescan while it is open forces a new review.
