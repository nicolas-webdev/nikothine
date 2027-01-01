import { useId } from "react";

export type ArtName = "clear" | "search" | "folder" | "error" | "spark" | "door" | "sync" | "machine";

/** What the small tile on the right shows, on a 24 grid. */
const SIGN: Record<ArtName, { path: string; colour: string }> = {
  clear: { path: "m6 12.5 4 4L18.5 8", colour: "var(--loaded)" },
  search: { path: "M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11M14.8 14.8 19 19", colour: "var(--ink)" },
  folder: { path: "M4 8a1.5 1.5 0 0 1 1.5-1.5H9L11 9h7.5A1.5 1.5 0 0 1 20 10.5V16a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16z", colour: "var(--accent)" },
  error: { path: "M12 5v8.5M12 18v.01", colour: "var(--limited)" },
  spark: { path: "M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z", colour: "var(--accent)" },
  door: { path: "M12 5v14M5 12h14", colour: "var(--accent)" },
  sync: { path: "M8 19V6M4.5 9.5 8 6l3.5 3.5M16 5v13M12.5 14.5 16 18l3.5-3.5", colour: "var(--accent)" },
  machine: { path: "M6 15V7.5A1.5 1.5 0 0 1 7.5 6h9A1.5 1.5 0 0 1 18 7.5V15M4 18h16", colour: "var(--ink)" },
};

/** Three tiles, as the app draws its skills: the doorway in front, and the state beside it. */
export function StateArt({ name, className = "h-[132px] w-[220px]" }: { name: ArtName; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const sign = SIGN[name];
  return (
    <svg viewBox="0 0 220 132" className={className} aria-hidden>
      <defs>
        <linearGradient id={`green-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#2fae79" />
          <stop offset="1" stopColor="#14704a" />
        </linearGradient>
        <filter id={`drop-${id}`} x="-40%" y="-30%" width="180%" height="190%">
          <feDropShadow dx="0" dy="7" stdDeviation="8" floodOpacity="0.16" />
        </filter>
      </defs>
      <g transform="rotate(-9 52 74)" filter={`url(#drop-${id})`}>
        <rect x="22" y="44" width="60" height="60" rx="16" fill="var(--raised)" stroke="var(--rule)" />
        <g fill="var(--soft)">
          <rect x="35" y="60" width="34" height="5" rx="2.5" opacity="0.38" />
          <rect x="35" y="71.5" width="24" height="5" rx="2.5" opacity="0.24" />
          <rect x="35" y="83" width="29" height="5" rx="2.5" opacity="0.24" />
        </g>
      </g>
      <g transform="rotate(9 168 74)" filter={`url(#drop-${id})`}>
        <rect x="138" y="44" width="60" height="60" rx="16" fill="var(--raised)" stroke="var(--rule)" />
        <path transform="translate(151 57) scale(1.42)" d={sign.path} fill="none" stroke={sign.colour} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g filter={`url(#drop-${id})`}>
        <rect x="71" y="20" width="78" height="78" rx="21" fill={`url(#green-${id})`} />
        <rect x="71.5" y="20.5" width="77" height="77" rx="20.5" fill="none" stroke="#fff" strokeOpacity="0.16" />
        <g transform="translate(80.6 19.5) scale(1.335)">
          <path
            d="M11.5 47V18.5a1 1 0 0 1 1-1h9.3A11.7 11.7 0 0 1 33.5 29.2V47a1 1 0 0 1-1 1h-5.3a1 1 0 0 1-1-1V30.4a3.6 3.6 0 0 0-7.2 0V47a1 1 0 0 1-1 1h-5.5a1 1 0 0 1-1-1Z"
            fill="#fff" transform="translate(0 -3.5)"
          />
          <circle cx="22.6" cy="41" r="3.3" fill="#fff" />
        </g>
      </g>
    </svg>
  );
}
