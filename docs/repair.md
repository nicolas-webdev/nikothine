# Repair problems

Find out what is broken or limited in your agents' setup, apply a repair you can undo, ask an agent for help with the rest, and keep an eye on changes in the background.

![A problem with its repair](../assets/screenshots/repair.png)

## Find problems

Open **Activity → Problems**, or choose **Review problems** on Home. Filter by agent, by whether a repair exists, or by text.

| Label | Meaning |
| --- | --- |
| **Safe to apply** | The repair takes nothing away that works |
| **Look first** | The repair can remove something you may want. Read the preview |
| **Review copies** | Some differing copies are protected by your choices. Review the rest |
| **Run a command** | You run a command in Terminal. It cannot be undone |
| **No repair yet** | nikothine has no repair. An agent can propose one |
| **Repair it elsewhere** | nikothine cannot make this change, for example because a file is protected |

Built-in repairs cover broken skill links, skills that cannot work without a missing MCP server, Grok Build reading Claude Code's trash, instructions loaded twice or not at all, outdated copies of rules, out-of-sync skill copies and outdated plugins. If you have Homebrew and a skill uses a common command that is missing, such as `rg`, `jq` or `gh`, nikothine offers the `brew install` command for you to run.

## Apply a repair

1. Open a problem. It explains why it matters, what to check first and which lines change. The affected skills or files are listed beside it.
2. Choose **Apply repair**.
3. Start a new agent session to pick up the change.

The button for safe repairs applies all of them at once, ignoring filters. Use **Previous** and **Next** to move through the list.

If you kept some differing copies [as is](sync.md#keep-a-difference) or excluded them in the Library, the out-of-sync repair offers to review only the remaining skills.

## Ask an agent for a proposal

For a problem without a repair, pick Claude Code, Codex or Grok Build and choose **Ask**. The agent uses the plan you already have with it.

It receives the problem and the relevant parts of the affected files, which its provider then processes. See [privacy](privacy.md#asking-an-agent). It runs without write access and returns text only.

nikothine checks the answer and shows a proposal: file changes, commands, steps only you can take, and anything it left out. Apply or **Discard** it. Applied file changes can be undone. One request runs at a time, for up to five minutes, and reading again discards an unused proposal.

## Fix problems in an agent session

**Fix with** opens Terminal with the agent you chose and a prepared prompt, for one problem or for all open ones. **Copy prompt** gives you the same text.

The prompt asks the agent to investigate and show one plan before editing. This is your own session with your usual settings and permissions, so nikothine cannot control or undo what the agent does there.

## Check the result

Press ⌘R to read again. nikothine reports which findings are gone and which are new. When several skills share one problem, fixing one clears its findings and the problem stays open for the others.

## Ignore a problem

Choose **Ignore** on a problem. It moves to its own group and is no longer counted. It returns if it affects another skill or agent, or starts blocking. **Stop ignoring** brings it back.

## Warnings for skill authors

Compatibility warnings that affect only copies managed by a plugin or installer are listed under **Warnings for skill authors** and are not counted. To fix one, update the source and reinstall, or [propose a change](sync.md#propose-a-change-to-shared-rules).

**Flagged plugins** below the list can turn off every plugin with flagged skills or older copies in one change. That also turns off their working skills and servers.

## Undo a change

Choose **Undo** right after a change. Later, open **Activity → History**, choose **Review & undo** and then **Undo**.

Undo refuses if a file was edited after the change, so it never overwrites newer work. **Edit → Undo** in the macOS menu is for text only.

History also shows differences noticed between scans, marked **Writer unknown**, and failed or skipped work with a link back to where you can retry.

## Monitor in the background

Choose **Activity → Monitoring → Start monitoring**. While nikothine runs, even with its window closed, it watches local agent folders and checks this Mac and your [managed machines](machines.md#manage-machines) every five minutes.

You get a macOS notification for a new problem, a Library copy that drifted or an unreachable machine. Ignored problems still count here.

### Approve one automatic repair

1. With **This Mac** selected, preview an eligible safe repair under **Automatic repair**.
2. Choose **Approve once**.

At the next local check nikothine verifies the exact edits and applies them once. If the preview would differ, it stops. **Revoke approval** cancels it, and **Stop monitoring** clears it too.

## From the terminal

```sh
nikothine fix                    # list repairs
nikothine fix broken-links       # preview one
nikothine fix broken-links --apply
nikothine fix --apply            # every safe repair
nikothine undo                   # list changes
nikothine undo <id>
```
