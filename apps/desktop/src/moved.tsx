import { rich } from "./i18n";
import type { Moved } from "./types";
import { AGENT } from "./words";

/** Says when an agent keeps its files somewhere nikothine does not look. */
export function MovedNotice({ moved, className = "" }: { moved?: Moved[]; className?: string }) {
  if (!moved?.length) return null;
  return (
    <div role="status" className={`text-[13px] leading-5 text-limited ${className}`}>
      {moved.map((m) => (
        <p key={m.variable}>
          {rich("{variable} moves the folder of {agent}. nikothine reads and changes only {path}, so what you see for {agent} may be incomplete.", {
            variable: <code>{m.variable}</code>, agent: AGENT[m.agent] ?? m.agent, path: <code>{m.standard}</code>,
          })}
        </p>
      ))}
    </div>
  );
}
