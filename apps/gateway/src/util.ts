import pkg from "../package.json";

export type Json = Record<string, unknown>;

export const VERSION: string = pkg.version;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const bad = (message: string) => new HttpError(400, "invalid_request", message);
export const notFound = (message = "Not found.") => new HttpError(404, "not_found", message);

export function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Own-property lookup, so names like `constructor` or `__proto__` never resolve. */
export function own<T>(rec: Record<string, T> | undefined, key: string): T | undefined {
  return rec && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

export function setOwn<T>(rec: Record<string, T>, key: string, value: T) {
  Object.defineProperty(rec, key, { value, enumerable: true, writable: true, configurable: true });
}

export function str(v: unknown, name: string, max = 200, min = 1): string {
  if (typeof v !== "string") throw bad(`${name} must be text.`);
  const s = v.trim();
  const len = [...s].length;
  if (len < min || len > max) throw bad(`${name} must be ${min}-${max} characters.`);
  if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)) throw bad(`${name} contains control characters.`);
  return s;
}

export function oneOf<T extends string>(v: unknown, options: readonly T[], name: string): T {
  if (typeof v !== "string" || !(options as readonly string[]).includes(v))
    throw bad(`${name} must be one of: ${options.join(", ")}.`);
  return v as T;
}

export function bool(v: unknown, name: string): boolean {
  if (typeof v !== "boolean") throw bad(`${name} must be true or false.`);
  return v;
}

export function obj(v: unknown, name: string): Json {
  if (!isObj(v)) throw bad(`${name} must be an object.`);
  return v;
}

export const iso = (ms: number) => new Date(ms).toISOString();

/** Deterministic JSON: object keys sorted, no whitespace. */
export function canonical(v: unknown, depth = 0): string {
  if (depth > 64) throw bad("Arguments are nested too deeply.");
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x, depth + 1)).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k], depth + 1)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

export function clip(s: string, max: number) {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
