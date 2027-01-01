# Monitoring

Monitoring checks this Mac and your managed machines in the background while the Mac app runs, and sends a macOS notification for new problems. It changes nothing unless you approve one previewed repair for the next check.

## Sub-features

- `monitor-checks` checks at once, every five minutes, and when the Library or machine list changes. This Mac is also rechecked when its agent files change.
- `monitor-alerts` notifies once about new skill or instruction problems, unreachable machines and mismatched Library copies.
- `monitor-approval` runs one previewed safe repair on this Mac at the next check.
- `monitor-choices` respects skill differences you kept as is in Sync.

## How to get to it (user POV)

- Choose **Activity** in the sidebar, then the **Monitoring** tab, open `#/monitoring`, or search for **Monitoring**.
- [History](./activity.md) links here with **Review approval** while a repair is approved, or **Check monitoring** after an error.

## Driving it with verify-nikothine

Preconditions:

- The default fixture (`v seed`, `v launch-browser`).
- Steps marked (native app) need the Mac app on a disposable home, such as `v build-native` then `v launch-native`, with notifications allowed. Steps marked (needs SSH) also need a managed machine from [Machines](./machines.md).

- **Open.** `v open '#/monitoring'` shows `Background checks` with one `Off` badge and the rows `This Mac`, `Other machines` and `Notifications`.
- **Browser limit.** `v see` shows `Start monitoring` disabled and `Requires the Mac app.` There is no `Last check` or `Automatic repair` section.
- **Add a machine.** `v click link "Add a machine"` opens `#/machines`. `v click link "Activity"` and `v click link "Monitoring"` return.
- **Eligible repair.** `v cli -- fix` lists `trash` as `safe` and `broken-links` as `look first`. Only safe repairs can be approved.
- **Start.** (native app) Choose **Start monitoring**. The badge turns `On` and `Last check` shows `This Mac` with `Just now`. On the default fixture it reads `1 machine · 1 needs attention`, `Check Activity → Problems for skill or instruction problems.` and an **Open Problems** link. A notification says `A check needs attention. Open Monitoring for details.`
- **Check again.** (native app) Choose **Check now**. It reads `Checking…` at the same width. The same problems send no second notification.
- **Library drift.** (native app) In [Library](./library.md), assign a copy that is missing. The next reading lists it, for example `Codex · verify-solo · Missing`, with an **Open Library** link.
- **Kept differences.** (native app) With `verify-drift` as the only problem, choose **Keep as is** for it in [Sync](./sync.md). The reading becomes `No problems found. Assigned Library copies are up to date.` Editing one copy brings the problem back.
- **Other machines.** (needs SSH) Each managed machine gets a row. Recent connections that are not managed get none. Editing a local skill refreshes only `This Mac`. An unreachable machine shows `Unknown. Check SSH access and the installed build.` and counts as `could not be checked`.
- **Revoke.** (native app) Under **Automatic repair**, choose **Preview** beside `Grok Build loads 1 skill from the trash`, then **Approve once**. `Approved once` appears and files stay unchanged. Choose **Revoke approval**, then **Check now**. Files stay unchanged.
- **Approve.** (native app) Approve the same repair and choose **Check now**. Expect `Applied one approved repair. Review or undo it in Activity → History on this Mac.` and a notification. Undo it in [History](./activity.md) and check again. The files stay restored.
- **Stop.** (native app) Approve a repair, then choose **Stop monitoring**. The badge turns `Off`, the results go and the approval is dropped.
- **Proof.** `v proof monitoring/off` writes `.ui-shots/verify/monitoring/off.png` and its snapshot.

## Gotchas

- Checks continue with the window closed and resume when the app reopens. Quitting the app pauses them.
- Any watched file change starts a check. If the approved files changed, the repair is refused with `Could not confirm the approved repair. Check Activity → Problems and preview again.` If only other files changed, the repair runs right away.
- While another machine is selected in the sidebar, an approval waits and the section says `Select This Mac to review eligible repairs.`
- Problems ignored in Problems still count here. **Keep as is** only covers out-of-sync skills, and older remote helpers ignore it.
- The first check after starting monitoring or reopening the app notifies again about existing problems.
