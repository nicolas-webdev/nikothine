# Skills

See which skills each agent loads and why, find and install new ones, and turn skills on or off, share them between agents or clean them up.

![The Skills screen](../assets/screenshots/skills.png)

## Browse your skills

Open **Agents → Skills**. Three views share the same filters:

- **List** shows each skill's source, copies, uses and last use. Sort by **Uses** or **Last used**.
- **Agents** is a table with one mark per agent. Click a mark to switch the skill.
- **Map** groups all skills by source. Point at a mark to see its reason.

Filter by name (press `/`), state, source or safety warnings. The name filter does not search descriptions.

| State | Meaning |
| --- | --- |
| Loaded | The agent loads the skill and nothing looks wrong |
| Limited | The agent loads it, but part of it will not work there |
| Blocked | The agent loads it, but it cannot do its job, for example because an MCP server is missing |
| Off | The agent does not load it. The skill page gives the reason |

## Understand one skill

![A skill page](../assets/screenshots/skill.png)

Open a skill to see its state in each agent, every folder or link it lives in, where it came from and who manages it. When copies differ, **Differences** shows the changed lines.

## Find and install a skill

![Discover](../assets/screenshots/discover.png)

1. Open **Agents → Discover**, or choose **Add a skill** on Home.
2. Search [skills.sh](https://skills.sh), pick a topic, or paste `owner/repository`, a GitHub or skills.sh link, or an `npx skills add` command. Your words are sent only when you search.
3. Open a result. nikothine reads the skill from GitHub at one commit and shows every file and a safety check.
4. Choose the agents. Leave **Keep in the Library** on if you want to [review updates later](sync.md#update-from-github).
5. Check **What changes** and choose **Install**.

One **Undo** removes it from all chosen agents. The skill page remembers the repository it came from.

Public repositories work without signing in. GitHub then allows about 60 requests an hour. Run `gh auth login` for a higher limit and for private repositories.

### The safety check

The check looks for known risky patterns, such as downloading and running a script, hidden text, instructions to ignore other rules or hide things from you, and references to places where keys are stored. If a skill is flagged, read the lines and tick **I read the flagged lines and trust this skill** before installing.

> [!WARNING]
> The check only knows a list of patterns. Finding nothing does not prove that a skill is safe.

## Turn a skill on or off

Use the switch on the skill page or in the **Agents** table. It applies at once and **Undo** reverses it. nikothine writes the agent's own setting, so other agents are not affected.

Where no switch exists, the page says why. fx has no switch for single skills. To switch many skills together, use [profiles](profiles.md).

## Give a skill to another agent

1. On the skill page, choose **Add…** or **Give to…**.
2. Pick how:
   - **Link** shares one folder, so both agents always see the same files.
   - **Copy** makes an independent folder.
   - **Move** takes the skill away from its old place.
3. Check the preview, including other agents that gain or lose the skill, and confirm.

**Give to more agents…** copies a skill to several agents in one change. It needs a single version of a skill you added yourself, on this Mac.

## Make copies the same

When two copies of a skill differ, choose **Use everywhere…** on the copy you want to keep and confirm. The other copies become links to it, so they cannot drift again. fx gets a copy because it does not follow links in its own folder.

The automatic repair keeps the newest copy, unless an installer manages one of them. Skills with the same name from a plugin, an agent or your claude.ai account count as separate skills.

## Delete a skill

Choose **Delete…** beside a location and confirm. A folder goes to the Trash and a link is removed. Undo works even after you empty the Trash.

Skills managed by a plugin, an agent, an installer, `npx skills` or your claude.ai account have no delete button. The page explains how to remove them.

## Files managed by another tool

nikothine leaves files alone that live in the Nix or Guix store, which includes files from home-manager, or in a Homebrew package. Links made by GNU Stow and files written by chezmoi stay editable.

If a script or another tool writes some of your agent files, list them in `managed.json` in `~/Library/Application Support/nikothine`, or `~/.local/share/nikothine` on Linux. Every field is optional:

```json
{
  "paths": ["~/my-kit", "~/.codex/AGENTS.md"],
  "skills": ["deploy-checklist"],
  "marker": ".managed-by-my-kit"
}
```

- `paths`: files and folders nikothine must not change.
- `skills`: names of skills that the tool provides. Sync does not install a skill with one of these names.
- `marker`: the name of a file the tool puts in every skill folder it installs.

nikothine does not edit, move or delete these files and keeps them out of sync. If `managed.json` has an error, nikothine changes nothing until you fix it. To protect a single settings or instruction file, you can also use [file protection](guide.md#settings).

## Share a skill

If the skill has a known repository, use **Copy install command** or **Copy skills.sh link** on its page. In Discover, **Copy install link** makes a `nikothine://install` link to that exact commit. Opening it shows the same review and never installs by itself.

For a skill you wrote, choose **Share in a profile…** and [export the profile](profiles.md#share-profiles) with its files.

## Usage counts

nikothine counts skill use from the logs your agents keep on this machine.

| Agent | Count |
| --- | --- |
| Claude Code, OpenCode | Exact, from recorded skill calls. For Claude Code this includes `/name` commands you typed |
| Codex, Grok Build, fx | Inferred from sessions that read the skill's file, marked with `~`. Editing a skill also counts |
| Antigravity | Unknown |

Unknown is never shown as 0. An agent with no recorded use also shows unknown.

## Clean up

Choose **Maintenance** beside the filters to see skills that may overlap, unused and rarely used skills with their estimated cost, and updates for GitHub sources in your Library. Maintenance changes nothing itself. Open a listed skill to turn it off.

## From the terminal

```sh
nikothine show my-skill
nikothine off my-skill codex
nikothine add my-skill grok --copy --apply
nikothine sync my-skill --apply
nikothine usage
```

See the [command-line reference](cli.md) for every option.
