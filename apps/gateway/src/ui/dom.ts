import { locale, m } from "../i18n";

type Child = Node | string | number | null | undefined | false;
type Props = Record<string, any>;

export function h(tag: string, props: Props | null = null, ...kids: (Child | Child[])[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && !k.startsWith("aria") && k !== "list") (el as any)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

let timer: number | undefined;
export function toast(msg: string) {
  document.getElementById("toast")?.remove();
  const t = h("div", { id: "toast", role: "status" }, msg);
  (document.querySelector("dialog[open]") ?? document.body).append(t);
  clearTimeout(timer);
  timer = window.setTimeout(() => t.remove(), msg.length > 80 ? 8000 : 3500);
}

/** The edit was based on old data; the page has been reloaded. */
export class StaleError extends Error {}
export class ApiError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

export async function busy(btn: HTMLButtonElement | null, fn: () => Promise<unknown>) {
  if (btn) btn.disabled = true;
  try {
    await fn();
  } catch (e) {
    toast((e as Error).message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function button(label: string, fn: () => unknown, cls = "") {
  const b = h("button", { type: "button", class: cls, onclick: () => busy(b, async () => fn()) }, label) as HTMLButtonElement;
  return b;
}

export function select(options: [string, string][], value: string, onchange: (v: string) => unknown, label: string) {
  const s = h("select", { "aria-label": label, onchange: () => busy(null, async () => onchange(s.value)) },
    options.map(([v, l]) => h("option", { value: v, selected: v === value }, l))) as HTMLSelectElement;
  return s;
}

export function seg(options: [string, string][], value: string, onchange: (v: string) => unknown, label: string) {
  return h("div", { class: "seg", role: "group", "aria-label": label },
    options.map(([v, l]) => {
      const b = button(l, () => (v === value ? undefined : onchange(v)));
      b.setAttribute("aria-pressed", String(v === value));
      return b;
    }));
}

export const field = (label: string, input: HTMLElement, hint?: string | Node) =>
  h("label", { class: "field" }, label, input, hint ? h("span", { class: "small" }, hint) : null);

export const pill = (text: string, tone = "") => h("span", { class: `pill ${tone}` }, text);
export const tile = (name: string) => h("span", { class: "tile", "aria-hidden": "true" }, [...name][0]?.toUpperCase());
export const two = (title: Child | Child[], sub?: Child | Child[]) =>
  h("div", { class: "grow wrap" }, h("div", null, title), sub ? h("div", { class: "muted small" }, sub) : null);

/** A button inside a dialog that reports failures in the dialog. */
export function choice(label: string, sub: string, fn: () => Promise<unknown>, cls = "") {
  const b = h("button", { type: "button", class: `choice ${cls}`, onclick: async () => {
    const form = b.closest("form")!;
    const err = form.querySelector<HTMLElement>(":scope > .error")!;
    const all = [...form.querySelectorAll<HTMLButtonElement>("button.choice")];
    all.forEach((x) => (x.disabled = true));
    b.classList.add("working");
    err.hidden = true;
    try {
      await fn();
    } catch (x) {
      err.textContent = (x as Error).message;
      err.hidden = false;
    } finally {
      all.forEach((x) => (x.disabled = false));
      b.classList.remove("working");
    }
  } }, h("strong", null, label), h("span", { class: "small muted" }, sub)) as HTMLButtonElement;
  return b;
}

export function dialog(title: string, body: (Child | Child[])[], opts: { submit?: string; onsubmit?: () => Promise<unknown>; wide?: boolean; danger?: boolean; cancel?: string } = {}) {
  const d = h("dialog", { class: opts.wide ? "wide" : "", "aria-label": title }) as HTMLDialogElement;
  const err = h("p", { class: "error", role: "alert", hidden: true });
  const ok = opts.onsubmit ? (h("button", { type: "submit", class: opts.danger ? "danger" : "primary" }, opts.submit ?? m.common.save) as HTMLButtonElement) : null;
  const form = h("form", {
    onsubmit: async (e: Event) => {
      e.preventDefault();
      if (!opts.onsubmit || !ok) return;
      ok.disabled = true;
      err.hidden = true;
      try {
        await opts.onsubmit();
        d.close();
      } catch (x) {
        if (x instanceof StaleError) {
          d.close();
          toast(x.message);
          return;
        }
        err.textContent = (x as Error).message;
        err.hidden = false;
      } finally {
        ok.disabled = false;
      }
    },
  }, h("h3", null, title), ...body, err, h("div", { class: "actions" }, button(opts.cancel ?? (ok ? m.common.cancel : m.common.done), () => d.close()), ok));
  d.append(form);
  d.addEventListener("close", () => {
    const t = d.querySelector("#toast");
    if (t) document.body.append(t);
    d.remove();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

export const confirmDo = (title: string, text: string, submit: string, fn: () => Promise<unknown>) =>
  void dialog(title, [h("p", { class: "muted" }, text)], { submit, onsubmit: fn, danger: true });

/** The browser's own regional format, as long as it is in the language being shown. */
export function dateLocale() {
  return globalThis.navigator?.languages?.find((l) => l.toLowerCase().split("-")[0] === locale) ?? locale;
}

export function ago(t: string) {
  const s = Math.round((Date.now() - Date.parse(t)) / 1000);
  if (s < 0) return m.time.left(Math.ceil(-s / 60));
  if (s < 60) return m.time.now;
  if (s < 3600) return m.time.minutes(Math.floor(s / 60));
  if (s < 86400) return m.time.hours(Math.floor(s / 3600));
  return new Date(t).toLocaleDateString(dateLocale());
}
