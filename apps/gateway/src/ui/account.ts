import { ago, busy, button, confirmDo, dialog, field, h, pill, tile, toast, two } from "./dom";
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
const pwHint = (m: Methods) => (!m.password ? "Your own password or the owner key." : m.ownerKey ? "Your gateway password or the owner key." : "The password you chose when you set up this gateway.");

export interface Ctx {
  methods: () => Methods;
  api: <T = any>(method: string, path: string, body?: unknown) => Promise<T>;
  signedIn: (csrf: string) => void;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
  copyable: (text: string) => HTMLElement;
}

export const brand = () => h("div", { class: "brand" }, h("img", { src: "/favicon.svg", alt: "", width: 24, height: 24 }), "nikothine gateway");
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
    h("p", null, "Set a new ", h("code", null, "GATEWAY_PASSWORD"), " where this gateway is hosted. On Vercel that's the project's Settings → Environment Variables. Then redeploy."),
    h("p", { class: "muted" }, "A new password signs everyone out and removes passkeys. Your connected services and apps keep working."),
    h("p", { class: "muted" }, "Locked out on your own server? Run ", h("code", null, "docker compose exec gateway node server.mjs unlock"), " or ", h("code", null, "npm run unlock"), " there."),
  ];
  if (!METHODS.ownerKey) return h("details", { class: "help" }, h("summary", null, "Forgot your password?"), h("div", { class: "stack small" }, reset));
  return h("details", { class: "help" },
    h("summary", null, "Forgot how to sign in?"),
    h("div", { class: "stack small" },
      h("p", null, "On the computer that holds your owner key, run this or choose ", h("strong", null, "Open dashboard"), " in nikothine:"),
      ctx.copyable("nikothine gateway login"),
      h("p", null, "The owner key is the value of ", h("code", null, "GATEWAY_ADMIN_PASSWORD"), ", created when the gateway was deployed. On a Mac, nikothine keeps it in your Keychain as “nikothine gateway owner key”. You can also type it into the password field."),
      h("p", { class: "muted" }, "Lost the key? Set a new GATEWAY_ADMIN_PASSWORD in your Vercel project and redeploy.")));
}

export function signInPage(ctx: Ctx, done: (csrf: string) => Promise<void>, opts: { note?: string; error?: string } = {}) {
  const canPasskey = passkeysWork();
  const usePasskey = challenger(ctx);
  // Newcomers with a chosen password have no passkey yet, so the password leads until one was used here.
  const lead = canPasskey && (!METHODS.password || localStorage.getItem("passkey") === "1");
  const pw = secret("current-password", { name: "password", autofocus: !lead });
  const err = h("p", { class: "error", role: "alert", hidden: !opts.error }, opts.error ?? "");
  const submit = h("button", { class: lead ? "" : "primary", type: "submit" }, "Sign in") as HTMLButtonElement;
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
  const pk = canPasskey ? (h("button", { type: "button", class: lead ? "primary" : "", onclick: () => attempt(async () => { const c = await usePasskey(); localStorage.setItem("passkey", "1"); return c; }) }, "Sign in with a passkey") as HTMLButtonElement) : null;
  const or = () => (pk ? h("div", { class: "or small muted" }, "or") : null);
  return h("div", { class: "login" }, h("div", { class: "panel stack signin" },
    brand(),
    h("div", null, h("h1", null, "Sign in"), h("p", { class: "muted" }, opts.note ?? "Manage what your agents can reach.")),
    err,
    lead ? [pk, or()] : null,
    h("form", { class: "stack", onsubmit: (e: Event) => { e.preventDefault(); void attempt(async () => {
      const r = await ctx.api("POST", "login", { password: pw.value });
      if (r.passkey && canPasskey && localStorage.getItem("nudge") !== "dismissed") sessionStorage.setItem("nudge", "passkey");
      return r.csrf;
    }); } },
      username(), field("Password", pw, pwHint(METHODS)), submit),
    lead ? null : [or(), pk],
    help(ctx)));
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
    const d = dialog("Confirm it's you", [
      h("p", { class: "muted" }, "Changing how you sign in needs a recent sign-in."),
      passkeysWork() && view?.passkeys.some((k) => k.here) ? button("Use a passkey", async () => finish(await usePasskey()), "primary") : null,
      username(),
      field("Password", pw, pwHint(ctx.methods())),
      ctx.methods().ownerKey ? h("p", { class: "muted small" }, "Or run ", h("code", null, "nikothine gateway login"), " and come back here.") : null,
    ], { submit: "Confirm", onsubmit: async () => finish((await ctx.api("POST", "login", { password: pw.value })).csrf) });
  };
}

export function addPasskey(ctx: Ctx) {
  const name = h("input", { value: deviceName(), required: true, maxLength: 60 }) as HTMLInputElement;
  let options = ctx.api("POST", "account/passkeys/options");
  options.catch(() => {});
  dialog("Add a passkey", [
    h("p", { class: "muted" }, "Your browser asks where to keep it. Next time you sign in with Touch ID, your face or a PIN."),
    field("Name", name, "Helps you recognize it later."),
  ], {
    submit: "Continue",
    onsubmit: async () => {
      let o;
      try {
        o = await options;
        const credential = await createPasskey(o);
        const before = localStorage.getItem(FORGET);
        if (!before) localStorage.setItem(FORGET, "show");
        try {
          localStorage.setItem("passkey", "1");
          await apply(ctx, "POST", "account/passkeys", { name: name.value, credential }, "Passkey added.");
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
  dialog(changing ? "Change password" : "Set a password", [
    username(),
    field("New password", a, `At least ${min} characters. A few unrelated words work well.`),
    field("Repeat password", b),
    changing ? h("p", { class: "muted small" }, "Other browsers are signed out.") : null,
  ], {
    submit: changing ? "Change password" : "Save password",
    onsubmit: async () => {
      if (a.value !== b.value) throw new Error("The passwords don't match.");
      await apply(ctx, "PUT", "account/password", { password: a.value }, changing ? "Password changed." : "Password saved.");
    },
  });
}

// Shown once, after the first passkey added in this browser.
const FORGET = "forget-hint";
function forgetHint(ctx: Ctx) {
  if (localStorage.getItem(FORGET) !== "show") return null;
  const box = h("aside", { class: "suggest stack gap", "aria-label": "Saved owner key" },
    two(h("strong", null, "Keep the owner key further from your agents"),
      "Optional. If nikothine saved your owner key on this computer, other programs running as you can read it. Now that you have a passkey, you can remove that copy. Keep the key in your password manager first. nikothine gateway login stops working here afterwards."),
    ctx.copyable(`nikothine gateway owner forget ${location.origin}`),
    h("div", null, button("Got it", () => { localStorage.setItem(FORGET, "done"); box.remove(); })));
  return box;
}

const noPasskeys = () => {
  if (location.hostname === "127.0.0.1") return `Passkeys need a host name. Open http://localhost:${location.port} to use one.`;
  return "This browser doesn't support passkeys here.";
};

export function accountPage(ctx: Ctx): (Node | null)[] {
  const v = view;
  if (!v) return [h("p", { class: "muted" }, "Loading…")];
  const can = !!v.rpId && passkeysWork();
  const m = v.configured ?? ctx.methods();
  return [
    h("section", null,
      h("div", { class: "head" }, h("h2", { class: "grow" }, "Passkeys"), can ? button("Add passkey", fresh(ctx, () => addPasskey(ctx)), "primary") : null),
      h("div", { class: "card" }, v.passkeys.length ? v.passkeys.map((k) => h("div", { class: "row" },
        tile(k.name),
        two(h("span", { class: "bar" }, h("strong", null, k.name), k.synced ? pill("Synced") : null, k.here ? null : pill(`For ${k.domain}`, "warn")),
          `Added ${ago(k.createdAt)} · ${k.usedAt ? `last used ${ago(k.usedAt)}` : "not used yet"}`),
        button("Remove", fresh(ctx, () => confirmDo(`Remove ${k.name}?`, "It stops working here and other browsers are signed out. You may also want to delete it from your password manager.", "Remove",
          () => apply(ctx, "DELETE", `account/passkeys/${encodeURIComponent(k.id)}`, undefined, "Passkey removed."))), "danger")))
        : h("div", { class: "row muted" }, can ? "No passkeys yet. A passkey signs you in with Touch ID, your face or your device PIN." : noPasskeys())),
      v.passkeys.length && m.ownerKey ? forgetHint(ctx) : null),
    h("h2", null, "Password"),
    h("div", { class: "card" }, m.password ? h("div", { class: "row" }, two("Gateway password", ["Set as ", h("code", null, "GATEWAY_PASSWORD"), " where this gateway is hosted."])) : null,
    h("div", { class: "row" },
      v.password ? two("Personal password", `Set ${ago(v.password.setAt)}`) : two(m.password ? "No extra password" : "No personal password", m.password ? "Optional. A second password you manage here." : "Optional. Useful where your passkey isn't available."),
      v.password ? button("Change", fresh(ctx, () => setPassword(ctx, true))) : button("Set password", fresh(ctx, () => setPassword(ctx))),
      v.password ? button("Remove", fresh(ctx, () => confirmDo("Remove your password?", `You can still sign in with a passkey or ${m.ownerKey ? "the owner key" : "the gateway password"}. Other browsers are signed out.`, "Remove",
        () => apply(ctx, "DELETE", "account/password", undefined, "Password removed."))), "danger") : null)),
    h("h2", null, "Sessions"),
    h("div", { class: "card" }, h("div", { class: "row" },
      two("Sign out everywhere", "Ends every dashboard session, including this one. Paired machines keep working."),
      button("Sign out everywhere", () => confirmDo("Sign out everywhere?", "Every browser signed in to this dashboard has to sign in again.", "Sign out everywhere", ctx.signOut), "danger"))),
    h("h2", null, "Recovery"),
    h("div", { class: "panel stack" },
      m.password ? h("p", { class: "muted" }, "To change or reset the gateway password, set a new ", h("code", null, "GATEWAY_PASSWORD"), " where the gateway is hosted and redeploy or restart it. That signs everyone out, lifts any lockout and removes passkeys and the extra password. Connected services, machines and apps keep working.") : null,
      m.ownerKey ? [h("p", { class: "muted" }, "The owner key (", h("code", null, "GATEWAY_ADMIN_PASSWORD"), ") always works. With it saved in nikothine, this opens the dashboard signed in:"),
      ctx.copyable(`nikothine gateway login ${location.origin}`)] : null),
  ];
}

/** A quiet suggestion after signing in with a link and having no other way in. */
export function nudge(ctx: Ctx, dismiss: () => void, passkeyOnly = false) {
  if (passkeyOnly)
    return h("aside", { class: "suggest bar nudge", "aria-label": "Set up sign-in" },
      two(h("strong", null, "Add a passkey"), "Sign in faster, and still get in if too many wrong passwords lock sign-in for a while."),
      button("Add passkey", () => addPasskey(ctx), "primary"),
      button("Not now", dismiss, "quiet"));
  return h("aside", { class: "suggest bar nudge", "aria-label": "Set up sign-in" },
    two(h("strong", null, "Make signing in easier"), passkeysWork() ? "Add a passkey or a password so you can sign in from any browser." : "Set a password so you can sign in from any browser."),
    passkeysWork() ? button("Add passkey", () => addPasskey(ctx), "primary") : null,
    button("Set password", () => setPassword(ctx), passkeysWork() ? "" : "primary"),
    button("Not now", dismiss, "quiet"));
}
