/** The engine's human-readable messages also travel over SSH, including from
 * older helpers. Translate only known complete sentences, after any decisions
 * based on the original error. Never apply these patterns to file contents. */
export const slot = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

export function interpolate(template: string, args: Record<string, string | number>): string {
  return template.replace(slot, (match, name: string) => Object.hasOwn(args, name) ? String(args[name]) : match);
}

/** Keep the original reason for classification and localization. JavaScript
 * exceptions and plain rejections from the native bridge represent it differently. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Dictionary = Readonly<Record<string, string>>;

export function engineTranslator(locale: string, engine: Dictionary, ui: Dictionary) {
  const list = new Intl.ListFormat(locale);
  const patterns = Object.entries(engine)
    .map(([source, text]) => {
      const parts = source.split(slot);
      const fixed = parts.reduce((size, part, i) => size + (i % 2 === 0 ? part.length : 0), 0);
      return { text, parts, fixed };
    })
    .filter(({ parts }) => parts.length > 1)
    .sort((a, b) => b.fixed - a.fixed);

  function translate(value: string, depth = 0): string {
    if (depth > 4 || !value) return value;
    if (Object.hasOwn(engine, value)) return engine[value]!;
    if (Object.hasOwn(ui, value)) return ui[value]!;
    for (const { text, parts, fixed } of patterns) {
      const first = parts[0]!;
      if (value.length <= fixed || !value.startsWith(first) || !value.endsWith(parts.at(-1)!)) continue;
      // Match each literal separator once, without backtracking over paths or
      // error details. Require the last literal to end at the end of the line.
      const args: Record<string, string> = Object.create(null);
      let start = first.length;
      for (let i = 1; i < parts.length; i += 2) {
        const name = parts[i]!;
        const next = parts[i + 1]!;
        const end = i + 2 === parts.length ? value.length - next.length : value.indexOf(next, start + 1);
        if (end <= start) break;
        let data = value.slice(start, end);
        if (name === "count" && !/^[\d,]+$/.test(data)) break;
        if (name === "error" || name === "reason") data = translate(data, depth + 1);
        if (name === "guards") {
          // An update refusal joins a warning for each affected component.
          // Split only at component names, preserving dots in branch names.
          data = data.split(/ (?=The installed (?:app|command-line tool) |This build )/)
            .map(guard => translate(guard, depth + 1)).join(locale === "ja" ? "" : " ");
        }
        if (name === "agents") data = list.format(data.split(/, (?:and )?| and /));
        args[name] = data;
        start = end + next.length;
        if (i + 2 === parts.length) return interpolate(text, args);
      }
    }
    // A failed operation can prefix a known reason with a path or a title.
    const separator = value.indexOf(": ");
    if (separator > 0) {
      const reason = value.slice(separator + 2);
      const localized = translate(reason, depth + 1);
      if (localized !== reason) return value.slice(0, separator + 2) + localized;
    }
    return value;
  }
  return (value: string) => translate(value);
}
