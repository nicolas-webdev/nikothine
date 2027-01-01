import { useRef, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { Dialog, Part } from "./dialog";
import { Failed, useLook } from "./preview";
import { registrationKey, serverSlots } from "./server-sets";
import { BrandTile } from "./tile";
import type { Scan, ServerAction } from "./types";
import { Icon, Path } from "./ui";
import { AGENT, plural, short } from "./words";
import { backendText, t } from "./i18n";

export type SwitchReview = {
  actions: ServerAction[];
  scan: Scan;
  fromMac?: string;
  peer?: { from: string; to: string; verify(chosen: ServerAction[]): Promise<void> };
};

/** Freeze what the user saw, even if a monitor scan arrives while the sheet is open. */
export function ServerReview({ review, data, close }: { review: SwitchReview; data: Data; close(): void }) {
  const { api } = useMachine();
  const dialog = useRef<HTMLDialogElement>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const choices = review.actions.filter(a => !skip.includes(registrationKey(a)));
  const stale = data.scan !== review.scan;
  const look = useLook(!stale && choices.length ? JSON.stringify(choices) : null, () => api.previewServers(choices));
  const preview = look && "preview" in look ? look.preview : null;
  const slots = new Map(serverSlots(review.scan).map(slot => [registrationKey(slot), slot]));
  return (
    <Dialog frame={dialog} title={t("Review MCP changes")} onClose={close}
      note={t("One undo restores all changed files. Start a new agent session to pick up the settings.")}
      confirm={t("Apply {changes}", { changes: plural(choices.length, "change") })}
      onConfirm={preview && !data.changes.busy && !stale ? () => {
        void data.changes.perform(async () => {
          await review.peer?.verify(choices);
          return api.changeServers(choices, preview.stamp);
        });
        dialog.current?.close();
      } : null}>
      <p className="mb-3 text-[13px] leading-5 text-soft [overflow-wrap:anywhere]">
        {review.fromMac
          ? t("These names match the saved list from Mac {machine}. Check the local service before turning it on. Accounts and addresses can differ.", { machine: review.fromMac })
          : review.peer
            ? t("Match the checked switches on {to} to {from}. Only existing registrations with matching targets are shown. Sign-ins stay on each machine.", { to: review.peer.to, from: review.peer.from })
            : t("Only the checked switches will change. Other servers, sign-ins and skill profiles stay as they are.")}
      </p>
      <ul className="card">
        {review.actions.map(action => {
          const key = registrationKey(action);
          const slot = slots.get(key)!;
          return (
            <li key={key}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                <input type="checkbox" className="size-4 shrink-0 accent-action" checked={!skip.includes(key)}
                  aria-label={t("{name} in {agent}", { name: action.name, agent: AGENT[action.agent] })}
                  onChange={e => setSkip(e.target.checked ? skip.filter(k => k !== key) : [...skip, key])} />
                <BrandTile name={action.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium [overflow-wrap:anywhere]">{action.name} · {AGENT[action.agent]}</span>
                  {slot.target && <span className="block text-[12px] text-soft [overflow-wrap:anywhere]">{slot.target}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-[13px]">
                  <span className="text-soft">{action.enabled ? t("Off") : t("On")}</span><Icon name="next" className="size-3" />
                  <b className="font-semibold">{skip.includes(key) ? t("Skip") : action.enabled ? t("On") : t("Off")}</b>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <Part>{t("Settings files")}</Part>
      <div className="min-h-10 text-[13px]">
        {stale ? <Failed>{t("The scan changed. Close this review and check the switches again.")}</Failed>
          : !choices.length ? <p role="status" className="text-soft">{t("Choose at least one change.")}</p>
          : !look ? <p role="status" className="text-soft">{t("Checking files…")}</p>
          : "error" in look ? <Failed>{backendText(look.error)}</Failed>
          : <ul className="space-y-1.5">{look.preview.edits.map(e =>
            <li key={e.path}><Path>{short(e.path, data.home)}</Path></li>)}</ul>}
      </div>
    </Dialog>
  );
}
