import type { Moved } from "./types";
import { AGENT } from "./words";

/** Says when an agent keeps its files somewhere nikothine does not look. */
export function MovedNotice({ moved, className = "" }: { moved?: Moved[]; className?: string }) {
  if (!moved?.length) return null;
  return (
    <div role="status" className={`text-[13px] leading-5 text-limited ${className}`}>
      {moved.map((m) => (
        <p key={m.variable}>
          <code>{m.variable}</code> moves the folder of {AGENT[m.agent] ?? m.agent}. nikothine reads and changes only <code>{m.standard}</code>, so what you see for {AGENT[m.agent] ?? m.agent} may be incomplete.
        </p>
      ))}
    </div>
  );
}
