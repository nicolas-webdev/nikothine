# Onboarding

The first launch shows a welcome screen that runs a read-only scan, lists the agents it found and lets you choose where to start. After **Continue** or **Skip** it does not appear again.

## Sub-features

- `onboarding-scan` lists detected agents without changing files or asking for a sign-in.
- `onboarding-start` opens Home, Discover, a new profile from the current skills, or Manage machines, depending on the chosen next step.
- `onboarding-skip` goes to the link that opened the app, or to Home, even while the scan is running.
- `onboarding-once` remembers that onboarding is done.
- `onboarding-states` reports an empty, incomplete, pending or failed scan.

## How to get to it (user POV)

- Open nikothine for the first time. There is no control in the app to show it again.

## Driving it with verify-nikothine

Preconditions:

- `v seed` made the default fixture and `v launch-browser` is serving it.
- `v sums` output is saved for comparison.

- **See detected agents.** Run `v open '#/' --first-run`. The heading is **Welcome to nikothine** and **Agents on this Mac** lists Claude Code, Codex and Grok Build. There is no sidebar. `v sums` is unchanged.
- **Start on Home.** Keep **See an overview of this Mac** and run `v click button "Continue"`. **3 problems to fix** opens ([Home](./home.md)).
- **Stay dismissed.** Run `v browser reload`. Home opens directly.
- **Start with a skill.** Run `v open '#/' --first-run`, `v select combobox "Where would you like to start?" "Add a skill"` and `v click button "Continue"`. **Discover** opens at `#/discover/skills` ([Discover](./discover.md)).
- **Start with a profile.** Repeat with `"Save current skills as a profile"`. The **Save current as Profile** editor opens at `#/profiles/new?from=current` ([Profiles](./profiles.md)).
- **Start with a machine.** Repeat with `"Connect another machine"`. **Manage machines** opens at `#/machines`. The browser notes that checking and installing needs the Mac app ([Machines](./machines.md)).
- **Skip.** Run `v open '#/' --first-run`, choose `"Connect another machine"` and run `v click button "Skip"`. Home opens at `#/`.
- **Skip to a link.** Run `v open '#/settings' --first-run` and `v click button "Skip"`. Settings opens at `#/settings`. `v sums` is still unchanged.
- **Incomplete scan.** Append a line `[[broken` to the fixture's `~/.codex/config.toml` by hand and run `v open '#/' --first-run`. The screen warns **Some settings could not be read. This scan may be incomplete.**
- **No agents.** Run `v seed --empty` and `v open '#/' --first-run`. The screen says **No agents detected.**, names the supported agents and offers only the overview and **Connect another machine**. **Continue** still works.
- **Pending and failed scans.** `v open '#/' --first-run --state loading` shows **Scanning this Mac…** with **Continue** disabled and **Skip** enabled. `--state error` shows **Could not scan this Mac. You can try again from Home.** and **Continue** leads to **Your agents could not be read** with **Try again**.
- **Proof.** On a fresh default fixture, run `v proof onboarding/welcome` before finishing. `.ui-shots/verify/onboarding/welcome.png` and its snapshot show the welcome screen and the three agents.

## Gotchas

- **Continue** always goes to the chosen step, replacing any link that opened the app. Only **Skip** keeps that link.
- `--first-run` clears all browser storage for the UI, including saved snapshots, server sets and Library assignments. Plain `v open` always skips onboarding.
- The list shows only agents nikothine manages. The fixture's `~/.cursor` folder adds no entry.
- Forced `--state` screens are not proof of a real scan.
