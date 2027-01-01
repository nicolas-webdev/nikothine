# Discover

Discover finds skills on skills.sh and GitHub and MCP servers in the official registry, shows what each one contains, and adds it to the agents you choose. A `nikothine://` install link opens the same review for one pinned revision of a skill.

## Sub-features

- `discover-skills` searches skills.sh by words or topic and browses collections and GitHub repositories.
- `discover-servers` searches the official MCP registry and lists popular servers.
- `discover-paste` reads `owner/repo`, GitHub and skills.sh links, `npx skills add`, server URLs, start commands, `mcp add` commands and MCP JSON.
- `discover-review` shows a skill's revision, safety check, files and the folders it would create.
- `discover-install` installs a skill in one or more agents with one undo and can keep it in the [Library](./library.md).
- `discover-link` copies a pinned `nikothine://install` link and reviews one that is pasted or opened.
- `discover-add` adds an MCP server to one or more agents with one undo, or offers a setup to copy when it needs a key.

## How to get to it (user POV)

- Choose **Agents** in the sidebar, then the **Discover** tab.
- Choose **Add a skill** or **Connect an MCP server** on [Home](./home.md) or in [Search](./search.md), **Add a skill** on [Skills](./skills.md), or **Add a server** on [MCP servers](./mcp.md).
- Open `#/discover`, `#/discover/servers`, `#/discover/skills?q=<words>` or `#/discover/skills?repo=<owner>/<repo>`.
- Open a `nikothine://install` link from another app (native app).

## Driving it with verify-nikothine

Preconditions:

- The browser UI is open on a fresh default fixture with `v open '#/discover'`. Save `v sums`.
- The network reaches skills.sh, GitHub and the MCP registry. Leave out `v github`. `v stand-in skills` serves `skills/web-design-guidelines` offline for the browse, review and install steps.
- Opening a link from outside needs the installed Mac app.

- **Search skills.** `v fill textbox "Search skills" "web-design-guidelines"`, then `v click button "Search" --in main`. `v expect "from skills.sh" 30000` shows results with a repository and an install count each.
- **Browse.** `v fill textbox "Search skills" "vercel-labs/agent-skills"`, then `v click button "Browse"`. The repository's skills are listed. `v fill searchbox "Filter these skills" "web-design"` narrows them.
- **Review.** `v browser click 'main li button'`, then `v expect "Keep in the Library" 60000`. The dialog shows `Version`, **Copy install link**, **Safety check** and **What changes**. Only Claude Code is ticked on a first run.
- **Install link.** **Copy install link** copies a link like the one below. `v click button "Cancel"`, fill `nikothine://install?repo=vercel-labs/agent-skills&path=skills/web-design-guidelines&commit=18e8440f8e9eebe072fe1617bf19af957e942a97` and `v click button "Review"`. The same dialog shows `Version 18e8440` and `v sums` is unchanged.
- **Install.** `v click checkbox "Codex"` adds a second new folder to the preview and `v sums` stays unchanged. `v click disclosure "Read the skill"` shows `SKILL.md` with a **File** menu. `v click button "Install in 2 agents"` reports `Install web-design-guidelines in Claude Code, Codex` and `v sums` changes.
- **Undo.** `v click button "Undo"`. `v sums` matches the saved one. The copy kept in the Library remains.
- **Bad link.** Fill `nikothine://install?repo=vercel-labs/agent-skills` and choose **Review**. `This install link needs a GitHub repository, a skill folder and a full revision.` appears.
- **Open a link (native app).** Open a copied link from another app. A bar above the toolbar reads `Shared skill` with the repository, folder and revision. **Review from GitHub…** opens the dialog and **Dismiss** drops it. A malformed link shows `Invalid skill link. Ask for a new link from Discover.` The browser has no such bar, so paste the link instead.
- **Search servers.** `v click button "MCP servers" --in main`, `v fill textbox "Search MCP servers" "weather"`, `v browser press Enter`. `v expect "from the official MCP registry" 40000`. **Show more** loads the next page.
- **Add a server.** Fill `claude mcp add --transport http verify-docs https://mcp.example.org/mcp` and choose **Review**. The dialog `Add verify-docs` keeps the last choice of agents and `v sums` is unchanged. `v click button "Add to 2 agents"` changes `v sums`, and `v click button "Undo"` restores it.
- **Key needed.** Fill `{"mcpServers":{"keyed":{"url":"https://mcp.example.org/mcp","headers":{"X-Api-Key":"x"}}}}` and choose **Review**. It says `This server needs X-Api-Key from you`, offers **Copy setup**, and the add button is disabled.
- **Proof.** `v proof discover/review` on the install dialog, saved under `.ui-shots/verify/discover/`. Keep `v sums` from before, after install and after undo.

## Gotchas

- Results, counts and order are live. A `?q=` address always searches words, so put links and commands in the field.
- Without a `gh` login GitHub allows about 60 reads an hour. Past that, a public skill fails with `GitHub's limit on requests is used up`.
- On the servers tab press Enter, because `search` is also a topic.
- A real paste of a link or command opens the review at once. `v fill` needs **Browse** or **Review**.
- An install link holds only a repository, a folder and a full commit. It never installs by itself.
- A risky skill keeps **Install** disabled until **I read the flagged lines and trust this skill** is ticked.
- The installed marks on skills compare names only. In the fixture Grok Build also reads what Claude Code gets.
- Adding a server works only on this Mac.
