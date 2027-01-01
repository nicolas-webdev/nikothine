import { ToolError, arr, group, never, cut, enc, flag, id, int, list, pick, req, s, text, type Api, type Args, type Service } from "./rest";

export const G = "https://www.googleapis.com/auth/";
const sc = (...n: string[]) => [...n.map((x) => G + x), "https://mail.google.com/"];
const READ = sc("gmail.readonly", "gmail.modify");
const META = [...READ, ...sc("gmail.metadata")];
const MODIFY = sc("gmail.modify");
const COMPOSE = sc("gmail.compose", "gmail.modify");
const SEND = sc("gmail.send", "gmail.compose", "gmail.modify");

const header = (m: any, name: string): string | undefined => arr(m?.payload?.headers).find((h) => String(h.name).toLowerCase() === name.toLowerCase())?.value;
const summary = (m: any) => ({
  ...pick(m, "id", "threadId", "labelIds", "snippet"),
  from: header(m, "From"), to: header(m, "To"), cc: header(m, "Cc"), subject: header(m, "Subject"), date: header(m, "Date"),
});

function parts(p: any): any[] {
  return p ? [p, ...arr(p.parts).flatMap(parts)] : [];
}
const decode = (d: unknown) => (typeof d === "string" ? Buffer.from(d, "base64url").toString("utf8") : "");
const ENTITIES: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" };
const HIDDEN = new Set(["style", "script", "head", "title"]);
const BREAKS = new Set(["p", "div", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** One forward pass: the input comes from strangers, so nothing here may backtrack. */
export function unhtml(input: string) {
  const h = input.slice(0, 400_000);
  const lower = h.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const out: string[] = [];
  let i = 0, openHead = false;
  while (i < h.length) {
    const open = h.indexOf("<", i);
    if (open < 0) {
      out.push(h.slice(i));
      break;
    }
    out.push(h.slice(i, open));
    if (h.startsWith("<!--", open)) {
      const end = h.indexOf("-->", open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const close = h.indexOf(">", open + 1);
    if (close < 0) {
      out.push(h.slice(open));
      break;
    }
    const m = /^(\/?)([a-z][a-z0-9]{0,9})/.exec(lower.slice(open + 1, Math.min(close, open + 13)));
    i = close + 1;
    if (!m) continue;
    const [, closing, tag] = m as unknown as [string, string, string];
    if (!closing && HIDDEN.has(tag)) {
      if (tag === "head" && openHead) continue;
      const end = lower.indexOf(`</${tag}`, i);
      // An unclosed <head> is common in sloppy mail; keep its text.
      if (end < 0) {
        if (tag !== "head") break;
        openHead = true;
        continue;
      }
      const after = h.indexOf(">", end);
      if (after < 0) break;
      i = after + 1;
    } else if (tag === "br" || (closing && BREAKS.has(tag))) out.push("\n");
  }
  return out.join("").replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_m, e: string) => ENTITIES[e]!).replace(/\n{3,}/g, "\n\n").trim();
}

function splitAddresses(v: string) {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (const ch of v.slice(0, 20_000)) {
    if (ch === '"') quoted = !quoted;
    if (ch === "," && !quoted) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function full(m: any, max = 30_000) {
  const all = parts(m?.payload);
  const body = (type: string) => all.filter((p) => p.mimeType === type && !p.filename).map((p) => decode(p.body?.data)).join("\n");
  return {
    ...summary(m),
    body: cut(body("text/plain") || unhtml(body("text/html")), max),
    attachments: all.filter((p) => p.filename).map((p) => ({ filename: p.filename, mimeType: p.mimeType, size: p.body?.size })),
  };
}

const META_Q = { format: "metadata", metadataHeaders: ["From", "To", "Cc", "Subject", "Date"] };
const address = /^[^\s@<>,;:"()\\]+@[^\s@<>,;:"()\\]+\.[^\s@<>,;:"()\\]+$/;
const mailParams = {
  to: list("Recipient email addresses, plain like ana@example.com.", { required: true }),
  cc: list("Cc email addresses."),
  bcc: list("Bcc email addresses."),
  subject: req("Subject line.", { max: 500 }),
  body: text("Plain-text body."),
};

function encodeHeader(v: string) {
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words: string[] = [];
  let chunk = "";
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch) > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
}

function mime(a: Args, extra: Record<string, string | undefined> = {}) {
  const lines: string[] = [];
  for (const [k, h] of [["to", "To"], ["cc", "Cc"], ["bcc", "Bcc"]] as const) if (a[k]?.length) lines.push(`${h}: ${a[k].join(", ")}`);
  lines.push(`Subject: ${encodeHeader(a.subject)}`);
  for (const [k, v] of Object.entries(extra)) if (v) lines.push(`${k}: ${v.replace(/[\r\n]+/g, " ")}`);
  lines.push("MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "");
  const body = Buffer.from(String(a.body).replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n");
  return Buffer.from(`${lines.join("\r\n")}\r\n${body}`).toString("base64url");
}
for (const k of ["to", "cc", "bcc"] as const) mailParams[k].pattern = address;
// A limit on any recipient field covers every recipient.
const mailLimits = { ...group("to", "cc", "bcc"), ...never("subject", "body") };

const message_id = id("Message ID from search_messages.");
const modify = (api: Api, m: string, add: string[] = [], remove: string[] = []) =>
  api(`/messages/${enc(m)}/modify`, { json: { addLabelIds: add, removeLabelIds: remove } }).then((r) => pick(r, "id", "threadId", "labelIds"));

export const gmail: Service = {
  name: "Gmail",
  base: "https://gmail.googleapis.com/gmail/v1/users/me",
  probe: (api) => api("/profile"),
  tools: [
    {
      name: "search_messages", kind: "read", scopes: READ,
      description: "Search the mailbox with Gmail search syntax. Returns sender, subject, date and a snippet for each message, newest first.",
      params: {
        query: s("Gmail search, e.g. 'from:ana@example.com is:unread newer_than:7d'. Empty lists recent mail."),
        label: s("Only messages with this label ID, e.g. INBOX.", { max: 100 }),
        limit: int("Maximum messages (default 10).", 1, 25),
        page_token: s("next_page_token from a previous result."),
      },
      async run(api, a) {
        const r = await api("/messages", { query: { q: a.query, labelIds: a.label, maxResults: a.limit ?? 10, pageToken: a.page_token } });
        const messages = await Promise.all(arr(r.messages).map((m) => api(`/messages/${enc(m.id)}`, { query: META_Q }).then(summary)));
        return { messages, next_page_token: r.nextPageToken };
      },
    },
    {
      name: "get_message", kind: "read", scopes: READ,
      description: "Read one email: headers, plain-text body and attachment names.",
      params: { message_id },
      run: async (api, a) => full(await api(`/messages/${enc(a.message_id)}`, { query: { format: "full" } })),
    },
    {
      name: "get_thread", kind: "read", scopes: READ,
      description: "Read the messages of an email conversation, oldest first (the latest 20).",
      params: { thread_id: id("Thread ID from search_messages.") },
      async run(api, a) {
        const r = await api(`/threads/${enc(a.thread_id)}`, { query: { format: "full" } });
        const all = arr(r.messages);
        return { id: r.id, total: all.length, messages: all.slice(-20).map((m) => full(m, 8000)) };
      },
    },
    {
      name: "list_labels", kind: "read", scopes: [...META, ...sc("gmail.labels")],
      description: "List Gmail labels with their IDs.",
      params: {},
      run: async (api) => ({ labels: arr((await api("/labels")).labels).map((l) => pick(l, "id", "name", "type")) }),
    },
    {
      name: "list_drafts", kind: "read", scopes: [...READ, ...sc("gmail.compose")],
      description: "List saved drafts with their draft IDs.",
      params: { limit: int("Maximum drafts (default 10).", 1, 20) },
      async run(api, a) {
        const r = await api("/drafts", { query: { maxResults: a.limit ?? 10 } });
        return { drafts: await Promise.all(arr(r.drafts).map(async (d) => ({ draft_id: d.id, ...summary((await api(`/drafts/${enc(d.id)}`, { query: { format: "metadata" } })).message) }))) };
      },
    },
    {
      name: "create_draft", kind: "write", scopes: COMPOSE,
      description: "Save a new email as a draft without sending it.",
      params: mailParams, limits: mailLimits,
      async run(api, a) {
        const r = await api("/drafts", { json: { message: { raw: mime(a) } } });
        return { draft_id: r.id, message_id: r.message?.id };
      },
    },
    {
      name: "send_message", kind: "write", scopes: SEND,
      description: "Send a new plain-text email immediately.",
      params: mailParams, limits: mailLimits,
      run: async (api, a) => pick(await api("/messages/send", { json: { raw: mime(a) } }), "id", "threadId"),
    },
    {
      name: "reply_to_message", kind: "write", scopes: MODIFY,
      description: "Reply immediately to the sender of an email, in the same thread.",
      params: { message_id, body: text("Plain-text reply."), reply_all: flag("Also include the other recipients.") },
      limits: never("body", "reply_all"),
      async run(api, a) {
        const m = await api(`/messages/${enc(a.message_id)}`, { query: { format: "metadata" } });
        const mine = arr(m.labelIds).includes("SENT");
        const to = mine ? header(m, "To") : (header(m, "Reply-To") ?? header(m, "From"));
        if (!to) throw new ToolError("That message has no sender to reply to.");
        let cc: string | undefined;
        if (a.reply_all) {
          const me = String((await api("/profile")).emailAddress ?? "").toLowerCase();
          cc = splitAddresses([mine ? undefined : header(m, "To"), header(m, "Cc")].filter(Boolean).join(","))
            .filter((x) => x && !(me && x.toLowerCase().includes(me))).join(", ") || undefined;
        }
        const subj = header(m, "Subject") ?? "";
        const mid = header(m, "Message-ID");
        const raw = mime({ subject: /^re:/i.test(subj) ? subj : `Re: ${subj}`, body: a.body }, {
          To: to, Cc: cc, "In-Reply-To": mid, References: [header(m, "References"), mid].filter(Boolean).join(" "),
        });
        return pick(await api("/messages/send", { json: { raw, threadId: m.threadId } }), "id", "threadId");
      },
    },
    {
      name: "send_draft", kind: "write", scopes: COMPOSE,
      description: "Send an existing draft immediately.",
      params: { draft_id: id("Draft ID.") },
      run: async (api, a) => pick(await api("/drafts/send", { json: { id: a.draft_id } }), "id", "threadId"),
    },
    {
      name: "modify_labels", kind: "write", scopes: MODIFY,
      description: "Add or remove labels on an email. Remove UNREAD to mark read, remove INBOX to archive, add STARRED to star.",
      params: { message_id, add: list("Label IDs to add."), remove: list("Label IDs to remove.") },
      limits: group("add", "remove"),
      async run(api, a) {
        if (!a.add?.length && !a.remove?.length) throw new ToolError("Give labels to add or remove.");
        if (a.add?.some((l: string) => ["TRASH", "SPAM"].includes(l.toUpperCase()))) throw new ToolError("Use trash_message to move mail to the trash.");
        return modify(api, a.message_id, a.add, a.remove);
      },
    },
    {
      name: "trash_message", kind: "destructive", scopes: MODIFY,
      description: "Move an email to the trash. Gmail deletes it for good after 30 days.",
      params: { message_id },
      run: async (api, a) => pick(await api(`/messages/${enc(a.message_id)}/trash`, { method: "POST", json: {} }), "id", "labelIds"),
    },
    {
      name: "delete_draft", kind: "destructive", scopes: COMPOSE,
      description: "Delete a draft permanently.",
      params: { draft_id: id("Draft ID.") },
      async run(api, a) {
        await api(`/drafts/${enc(a.draft_id)}`, { method: "DELETE" });
        return { deleted: a.draft_id };
      },
    },
  ],
};
