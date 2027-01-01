import { m, rich } from "../i18n";
import { ago, busy, button, confirmDo, dialog, field, h, pill, tile, toast, two } from "./dom";
import { languagePicker } from "./language";
import { createPasskey, deviceName, getPasskey, passkeysWork } from "./passkey";

export interface AccountView {
  rpId: string | null;
  passkeys: { id: string; name: string; domain: string; here: boolean; synced: boolean; createdAt: string; usedAt: string | null }[];
  password: { setAt: string } | null;
  freshUntil: string;
  minPassword: number;
  configured?: Methods;
}

/** Which ways in were configured where the gateway is hosted. */
export interface Methods { password: boolean; ownerKey: boolean }
const hinted = document.querySelector('meta[name="gateway-signin"]')?.getAttribute("content") ?? "key";
const METHODS: Methods = { password: hinted === "password" || hinted === "both", ownerKey: hinted !== "password" };
const pwHint = (ways: Methods) => (!ways.password ? m.signin.anyPassword : ways.ownerKey ? m.signin.eitherPassword : m.signin.chosenPassword);

export interface Ctx {
  methods: () => Methods;
  api: <T = any>(method: string, path: string, body?: unknown) => Promise<T>;
  signedIn: (csrf: string) => void;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
  copyable: (text: string) => HTMLElement;
}

export const brand = () => h("div", { class: "brand" }, h("img", { src: "/favicon.svg", alt: "", width: 24, height: 24 }), h("span", null, m.title));
const code = (text: string) => h("code", null, text);
// Lets password managers file the password under one name.
const username = () => h("input", { type: "text", name: "username", autocomplete: "username", value: "owner", readOnly: true, hidden: true, tabIndex: -1 });
const secret = (autocomplete: string, props: object = {}) => h("input", { type: "password", autocomplete, required: true, ...props }) as HTMLInputElement;

/** Fetches a challenge ahead of the click, because some browsers want the passkey prompt right away. */
function challenger(ctx: Ctx) {
  let ready: { at: number; p: Promise<any> } | null = null;
  const fetchOne = () => {
    const p = ctx.api("POST", "passkey/options");
    p.catch(() => {});
    ready = { at: Date.now(), p };
  };
  if (passkeysWork()) fetchOne();
  return async () => {
    if (!ready || Date.now() - ready.at > 180_000) fetchOne();
    const { p } = ready!;
    ready = null;
    try {
      const credential = await getPasskey(await p);
      return (await ctx.api("POST", "passkey/login", { credential })).csrf as string;
    } finally {
      fetchOne();
    }
  };
}

function help(ctx: Ctx) {
  const reset = [
    h("p", null, rich(m.signin.resetPassword, { code: code("GATEWAY_PASSWORD") })),
    h("p", { class: "muted" }, m.signin.resetEffect),
    h("p", { class: "muted" }, rich(m.signin.lockedOut, { first: code("docker compose exec gateway node server.mjs unlock"), second: code("npm run unlock") })),
  ];
  if (!METHODS.ownerKey) return h("details", { class: "help" }, h("summary", null, m.signin.forgotPassword), h("div", { class: "stack small" }, reset));
  return h("details", { class: "help" },
    h("summary", null, m.signin.forgot),
    h("div", { class: "stack small" },
      h("p", null, rich(m.signin.ownerRun, { button: h("strong", null, m.signin.openDashboard) })),
      ctx.copyable("nikothine gateway login"),
      h("p", null, rich(m.signin.ownerIs, { code: code("GATEWAY_ADMIN_PASSWORD") })),
      h("p", { class: "muted" }, m.signin.ownerLost)));
}

export function signInPage(ctx: Ctx, done: (csrf: string) => Promise<void>, opts: { note?: string; error?: string } = {}) {
  const canPasskey = passkeysWork();
  const usePasskey = challenger(ctx);
  // Newcomers with a chosen password have no passkey yet, so the password leads until one was used here.
  const lead = canPasskey && (!METHODS.password || localStorage.getItem("passkey") === "1");
  const pw = secret("current-password", { name: "password", autofocus: !lead });
  const err = h("p", { class: "error", role: "alert", hidden: !opts.error }, opts.error ?? "");
  const submit = h("button", { class: lead ? "" : "primary", type: "submit" }, m.common.signIn) as HTMLButtonElement;
  const attempt = async (fn: () => Promise<string>) => {
    err.hidden = true;
    submit.disabled = true;
    if (pk) pk.disabled = true;
    try {
      await done(await fn());
    } catch (x) {
      err.textContent = (x as Error).message;
      err.hidden = false;
    } finally {
      submit.disabled = false;
      if (pk) pk.disabled = false;
    }
  };
  const pk = canPasskey ? (h("button", { type: "button", class: lead ? "primary" : "", onclick: () => attempt(async () => { const c = await usePasskey(); localStorage.setItem("passkey", "1"); return c; }) }, m.signin.passkey) as HTMLButtonElement) : null;
  const or = () => (pk ? h("div", { class: "or small muted" }, m.signin.or) : null);
  return h("div", { class: "login" }, h("div", { class: "panel stack signin" },
    brand(),
    h("div", null, h("h1", null, m.common.signIn), h("p", { class: "muted" }, opts.note ?? m.signin.lede)),
    err,
    lead ? [pk, or()] : null,
    h("form", { class: "stack", onsubmit: (e: Event) => { e.preventDefault(); void attempt(async () => {
      const r = await ctx.api("POST", "login", { password: pw.value });
      if (r.passkey && canPasskey && localStorage.getItem("nudge") !== "dismissed") sessionStorage.setItem("nudge", "passkey");
      return r.csrf;
    }); } },
      username(), field(m.signin.password, pw, pwHint(METHODS)), submit),
    lead ? null : [or(), pk],
    help(ctx),
    languagePicker()));
}

// ---- account ----

let view: AccountView | null = null;
export const setAccount = (v: AccountView) => void (view = v);
const stale = () => !!view && Date.now() > Date.parse(view.freshUntil) - 30_000;

async function apply(ctx: Ctx, method: string, path: string, body: unknown, msg: string) {
  const r = await ctx.api<AccountView & { csrf?: string }>(method, path, body);
  if (r.csrf) ctx.signedIn(r.csrf);
  view = r;
  toast(msg);
  await ctx.reload();
}

/** Runs `fn`, asking the owner to confirm it's them first when their sign-in is old. */
function fresh(ctx: Ctx, fn: () => unknown) {
  return () => {
    if (!stale()) return fn();
    const usePasskey = challenger(ctx);
    const pw = secret("current-password");
    const finish = async (csrf: string) => {
      ctx.signedIn(csrf);
      view = await ctx.api<AccountView>("GET", "account");
      d.close();
      void busy(null, async () => fn());
    };
    const d = dialog(m.account.confirmTitle, [
      h("p", { class: "muted" }, m.account.confirmHint),
      passkeysWork() && view?.passkeys.some((k) => k.here) ? button(m.account.usePasskey, async () => finish(await usePasskey()), "primary") : null,
      username(),
      field(m.signin.password, pw, pwHint(ctx.methods())),
      ctx.methods().ownerKey ? h("p", { class: "muted small" }, rich(m.account.orRun, { code: code("nikothine gateway login") })) : null,
    ], { submit: m.account.confirm, onsubmit: async () => finish((await ctx.api("POST", "login", { password: pw.value })).csrf) });
  };
}

export function addPasskey(ctx: Ctx) {
  const name = h("input", { value: deviceName(), required: true, maxLength: 60 }) as HTMLInputElement;
  let options = ctx.api("POST", "account/passkeys/options");
  options.catch(() => {});
  dialog(m.account.addPasskeyTitle, [
    h("p", { class: "muted" }, m.account.addPasskeyHint),
    field(m.common.name, name, m.account.nameHint),
  ], {
    submit: m.common.continue,
    onsubmit: async () => {
      let o;
      try {
        o = await options;
        const credential = await createPasskey(o);
        const before = localStorage.getItem(FORGET);
        if (!before) localStorage.setItem(FORGET, "show");
        try {
          localStorage.setItem("passkey", "1");
          await apply(ctx, "POST", "account/passkeys", { name: name.value, credential }, m.account.passkeyAdded);
        } catch (e) {
          if (!before) localStorage.removeItem(FORGET);
          throw e;
        }
      } catch (e) {
        options = ctx.api("POST", "account/passkeys/options");
        options.catch(() => {});
        throw e;
      }
    },
  });
}

export function setPassword(ctx: Ctx, changing = false) {
  const min = view?.minPassword ?? 12;
  const a = secret("new-password", { minLength: min, maxLength: 256 });
  const b = secret("new-password", { minLength: min, maxLength: 256 });
  dialog(changing ? m.account.changePassword : m.account.setPasswordTitle, [
    username(),
    field(m.account.newPassword, a, m.account.newPasswordHint(min)),
    field(m.account.repeatPassword, b),
    changing ? h("p", { class: "muted small" }, m.account.othersSignedOut) : null,
  ], {
    submit: changing ? m.account.changePassword : m.account.savePassword,
    onsubmit: async () => {
      if (a.value !== b.value) throw new Error(m.account.mismatch);
      await apply(ctx, "PUT", "account/password", { password: a.value }, changing ? m.account.passwordChanged : m.account.passwordSaved);
    },
  });
}

// Shown once, after the first passkey added in this browser.
const FORGET = "forget-hint";
function forgetHint(ctx: Ctx) {
  if (localStorage.getItem(FORGET) !== "show") return null;
  const box = h("aside", { class: "suggest stack gap", "aria-label": m.account.forgetLabel },
    two(h("strong", null, m.account.forgetTitle), m.account.forgetText),
    ctx.copyable(`nikothine gateway owner forget ${location.origin}`),
    h("div", null, button(m.account.gotIt, () => { localStorage.setItem(FORGET, "done"); box.remove(); })));
  return box;
}

const noPasskeys = () => {
  if (location.hostname === "127.0.0.1") return m.account.needsHost(`http://localhost:${location.port}`);
  return m.account.unsupported;
};

export function accountPage(ctx: Ctx): (Node | null)[] {
  const v = view;
  if (!v) return [h("p", { class: "muted" }, m.common.loading)];
  const can = !!v.rpId && passkeysWork();
  const ways = v.configured ?? ctx.methods();
  return [
    h("section", null,
      h("div", { class: "head" }, h("h2", { class: "grow" }, m.account.passkeys), can ? button(m.account.addPasskey, fresh(ctx, () => addPasskey(ctx)), "primary") : null),
      h("div", { class: "card" }, v.passkeys.length ? v.passkeys.map((k) => h("div", { class: "row" },
        tile(k.name),
        two(h("span", { class: "bar" }, h("strong", null, k.name), k.synced ? pill(m.account.synced) : null, k.here ? null : pill(m.account.forDomain(k.domain), "warn")),
          m.account.added(ago(k.createdAt), k.usedAt ? ago(k.usedAt) : null)),
        button(m.common.remove, fresh(ctx, () => confirmDo(m.manage.removeTitle(k.name), m.account.removeText, m.common.remove,
          () => apply(ctx, "DELETE", `account/passkeys/${encodeURIComponent(k.id)}`, undefined, m.account.passkeyRemoved))), "danger")))
        : h("div", { class: "row muted" }, can ? m.account.noPasskeys : noPasskeys())),
      v.passkeys.length && ways.ownerKey ? forgetHint(ctx) : null),
    h("h2", null, m.signin.password),
    h("div", { class: "card" }, ways.password ? h("div", { class: "row" }, two(m.account.gatewayPassword, rich(m.account.setAs, { code: code("GATEWAY_PASSWORD") }))) : null,
    h("div", { class: "row" },
      v.password ? two(m.account.personal, m.account.personalSet(ago(v.password.setAt))) : two(ways.password ? m.account.noExtra : m.account.noPersonal, ways.password ? m.account.extraHint : m.account.personalHint),
      v.password ? button(m.account.change, fresh(ctx, () => setPassword(ctx, true))) : button(m.account.setPassword, fresh(ctx, () => setPassword(ctx))),
      v.password ? button(m.common.remove, fresh(ctx, () => confirmDo(m.account.removePasswordTitle, m.account.removePasswordText(ways.ownerKey), m.common.remove,
        () => apply(ctx, "DELETE", "account/password", undefined, m.account.passwordRemoved))), "danger") : null)),
    h("h2", null, m.account.sessions),
    h("div", { class: "card" }, h("div", { class: "row" },
      two(m.account.everywhere, m.account.everywhereHint),
      button(m.account.everywhere, () => confirmDo(m.account.everywhereTitle, m.account.everywhereText, m.account.everywhere, ctx.signOut), "danger"))),
    h("h2", null, m.account.recovery),
    h("div", { class: "panel stack" },
      ways.password ? h("p", { class: "muted" }, rich(m.account.recoveryPassword, { code: code("GATEWAY_PASSWORD") })) : null,
      ways.ownerKey ? [h("p", { class: "muted" }, rich(m.account.recoveryOwner, { code: code("GATEWAY_ADMIN_PASSWORD") })),
      ctx.copyable(`nikothine gateway login ${location.origin}`)] : null),
  ];
}

/** A quiet suggestion after signing in with a link and having no other way in. */
export function nudge(ctx: Ctx, dismiss: () => void, passkeyOnly = false) {
  if (passkeyOnly)
    return h("aside", { class: "suggest bar nudge", "aria-label": m.account.nudgeLabel },
      two(h("strong", null, m.account.nudgePasskey), m.account.nudgePasskeyText),
      button(m.account.addPasskey, () => addPasskey(ctx), "primary"),
      button(m.account.notNow, dismiss, "quiet"));
  return h("aside", { class: "suggest bar nudge", "aria-label": m.account.nudgeLabel },
    two(h("strong", null, m.account.easier), passkeysWork() ? m.account.easierEither : m.account.easierPassword),
    passkeysWork() ? button(m.account.addPasskey, () => addPasskey(ctx), "primary") : null,
    button(m.account.setPassword, () => setPassword(ctx), passkeysWork() ? "" : "primary"),
    button(m.account.notNow, dismiss, "quiet"));
}
