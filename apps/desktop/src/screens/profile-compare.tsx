import { useRef, useState } from "react";
import { Dialog } from "../dialog";
import { compareSkills } from "../profile-list";
import { link } from "../route";
import type { Profile } from "../types";
import { number, plural } from "../words";
import { LABEL, ProfileFilter } from "./profile-preview";

export function CompareProfiles({ profiles, initial, loaded, close }: {
  profiles: Profile[];
  initial: string;
  loaded: Set<string>;
  close(): void;
}) {
  const frame = useRef<HTMLDialogElement>(null);
  const [first, setFirst] = useState(initial);
  const [second, setSecond] = useState("");
  const [search, setSearch] = useState("");
  const left = profiles.find((p) => p.id === first) ?? profiles[0]!;
  const right = profiles.find((p) => p.id === second && p.id !== left.id);
  const diff = compareSkills(left.skills, right?.skills ?? [...loaded]);
  const groups = [
    { label: "Only in " + left.name, skills: diff.left },
    { label: "In both", skills: diff.both },
    { label: right ? "Only in " + right.name : "Only loaded now", skills: diff.right },
  ];
  const term = search.toLowerCase().trim();
  return (
    <Dialog frame={frame} wide title="Compare skills" onClose={close} confirm="Open profile"
      note={<>Open <strong className="[overflow-wrap:anywhere]">{left.name}</strong></>}
      onConfirm={() => { location.hash = link(["profiles", left.id]); }}>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <label className="min-w-0">
          <span className={LABEL}>Profile</span>
          <select className="field-control w-full" value={left.id} onChange={(e) => {
            if (e.target.value === second) setSecond(left.id);
            setFirst(e.target.value);
          }}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className={LABEL}>Compare with</span>
          <select className="field-control w-full" value={right?.id ?? ""} onChange={(e) => setSecond(e.target.value)}>
            <option value="">Loaded now · {number(loaded.size)}</option>
            {profiles.filter((p) => p.id !== left.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-soft">
          {diff.left.length || diff.right.length
            ? `${plural(diff.left.length + diff.right.length, "difference")} · ${number(diff.both.length)} in common`
            : "Both sets contain the same skills."}
        </p>
        <div className="flex"><ProfileFilter label="Find a skill" value={search} onChange={setSearch} /></div>
      </div>
      <div className="mt-3 grid grid-cols-3 divide-x divide-rule panel [overflow-wrap:anywhere]">
        {groups.map(({ label, skills }, i) => {
          const names = skills.filter((s) => s.toLowerCase().includes(term));
          return (
            <section key={i} className="min-w-0 p-3">
              <h3 className="font-semibold">{label} <span className="text-soft">({number(names.length)})</span></h3>
              {names.length ? (
                <ul className="mt-2 space-y-1.5 text-[13px]">
                  {names.map((name) => <li key={name}>{name}</li>)}
                </ul>
              ) : <p className="mt-2 text-soft">{term ? "No matches" : "None"}</p>}
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}
