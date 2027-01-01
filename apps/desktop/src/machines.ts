import type { Capacity, Destination } from "./types";
import { storage } from "./storage";

export function address({ host, port }: Destination) {
  if (port === null) return host;
  if (!host.includes(":")) return `${host}:${port}`;
  const at = host.lastIndexOf("@") + 1;
  return `${host.slice(0, at)}[${host.slice(at)}]:${port}`;
}

/** The command that shows in Terminal whether SSH reaches a machine without a password. */
export function sshCommand({ host, port }: Destination) {
  return `ssh -o BatchMode=yes${port === null ? "" : ` -p ${port}`} ${host} true`;
}

export function destination(host: string, port: string): Destination | null {
  const text = host.trim();
  const name = /^[a-z0-9_][a-z0-9_.-]*$/i;
  const [first = "", second, extra] = text.split("@");
  const machine = second ?? first;
  if (extra !== undefined || (second !== undefined && !name.test(first))) return null;
  if (!name.test(machine)) {
    if (!/^[a-f0-9.:]+$/i.test(machine)) return null;
    try {
      new URL(`http://[${machine}]/`);
    } catch {
      return null;
    }
  }
  if (text.length > 320 || (port && (!/^\d+$/.test(port) || +port < 1 || +port > 65535))) return null;
  return { host: text, port: port === "" ? null : Number(port) };
}

/** Only successful SSH destinations are remembered, with no account settings. */
export function recent(text: string | null, limit = 8): Destination[] {
  try {
    const values: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(values)) return [];
    return values.flatMap((v) => {
      if (typeof v?.host !== "string" || (v.port !== null && typeof v.port !== "number")) return [];
      return destination(v.host, String(v.port ?? "")) ?? [];
    }).slice(0, limit);
  } catch {
    return [];
  }
}

export const MANAGED = "managed-destinations";
export const RECENT = "ssh-destinations";
export function managed() {
  return recent(storage.getItem(MANAGED), Infinity);
}

export function separate(pinned: Destination[], history: Destination[]) {
  const keys = new Set(pinned.map(address));
  return history.filter(item => !keys.has(address(item)));
}

/** The local Mac is also an available destination when browsing a remote one. */
export function syncPeers(current: Destination | null, pinned = managed(), history = recent(storage.getItem(RECENT))) {
  const others = [...pinned, ...separate(pinned, history)];
  return current ? [null, ...others.filter((item) => address(item) !== address(current))] : others;
}

export function space(capacity: Capacity | null) {
  if (!capacity || capacity.total <= 0) return null;
  const gib = 1024 ** 3;
  const unit = capacity.total < gib ? gib / 1024 : gib;
  const digits = capacity.total >= 100 * unit ? 0 : 1;
  const amount = (n: number) => (n / unit).toFixed(digits);
  return {
    text: `${amount(capacity.used)} / ${amount(capacity.total)} ${unit === gib ? "GiB" : "MiB"}`,
    percent: (capacity.used / capacity.total) * 100,
  };
}
