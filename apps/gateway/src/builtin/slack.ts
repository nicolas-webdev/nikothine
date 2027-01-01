import { UpstreamError } from "../upstream";
import { ToolError, arr, never, cut, int, pick, req, s, text, type Api, type Service } from "./rest";

const channel = req("Channel ID, e.g. C0123456789, from list_channels.", { pattern: /^[CGD][A-Z0-9]{6,20}$/ });
const ts = (d: string, required = true) => s(`${d} Message timestamp, e.g. 1700000000.000100.`, { required, pattern: /^\d{9,11}(\.\d{1,6})?$/ });
const cursor = s("next_cursor from a previous result.", { max: 500 });
const limit = (d: number, max = 200) => int(`Maximum results (default ${d}).`, 1, max);

// Form encoding works for every Web API method.
const call = (api: Api, method: string, form: Record<string, unknown> = {}) => api(`/${method}`, { form });
const next = (r: any) => r.response_metadata?.next_cursor || undefined;
const msg = (m: any) => ({
  ...pick(m, "ts", "user", "username", "bot_id", "subtype", "thread_ts", "reply_count"),
  text: cut(m.text ?? "", 8000),
  ...(arr(m.reactions).length ? { reactions: m.reactions.map((r: any) => `${r.name} ${r.count}`) } : {}),
  ...(arr(m.files).length ? { files: m.files.map((f: any) => f.name) } : {}),
});
const user = (u: any) => ({ ...pick(u, "id", "name", "real_name", "tz", "is_bot"), title: u.profile?.title || undefined, display_name: u.profile?.display_name || undefined });
const sent = (r: any) => pick(r, "channel", "ts");

export const slack: Service = {
  name: "Slack",
  base: "https://slack.com/api",
  probe: (api) => call(api, "auth.test"),
  check(b) {
    if (b?.ok) return;
    const e = typeof b?.error === "string" ? b.error.slice(0, 80) : "unknown_error";
    if (["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"].includes(e)) throw new UpstreamError("auth", "Slack rejected the credentials.", 401);
    if (e === "missing_scope") throw new ToolError(`Slack refused: the connector lacks the scope ${String(b.needed ?? "").slice(0, 100)}.`, true);
    if (e === "not_in_channel") throw new ToolError("Slack refused: the app isn't in that channel. Invite it to the channel first.");
    if (e === "already_reacted") return;
    throw new ToolError(`Slack refused: ${e}.`);
  },
  tools: [
    {
      name: "list_channels", kind: "read", scopes: ["channels:read"],
      description: "List public channels with their IDs and whether this connection is a member.",
      params: { limit: limit(100), cursor },
      async run(api, a) {
        const r = await call(api, "conversations.list", { types: "public_channel", exclude_archived: true, limit: a.limit ?? 100, cursor: a.cursor });
        return { channels: arr(r.channels).map((c) => ({ ...pick(c, "id", "name", "is_member", "num_members"), topic: c.topic?.value || undefined })), next_cursor: next(r) };
      },
    },
    {
      name: "read_channel", kind: "read", scopes: ["channels:history", "groups:history", "im:history"],
      description: "Read recent messages in a channel, newest first.",
      params: { channel, limit: limit(30), oldest: ts("Only after this.", false), latest: ts("Only before this.", false), cursor },
      limits: never("oldest", "latest"),
      async run(api, a) {
        const r = await call(api, "conversations.history", { channel: a.channel, limit: a.limit ?? 30, oldest: a.oldest, latest: a.latest, cursor: a.cursor });
        return { messages: arr(r.messages).map(msg), next_cursor: next(r) };
      },
    },
    {
      name: "read_thread", kind: "read", scopes: ["channels:history", "groups:history", "im:history"],
      description: "Read a message and the replies in its thread.",
      params: { channel, thread_ts: ts("Parent message."), limit: limit(50), cursor },
      async run(api, a) {
        const r = await call(api, "conversations.replies", { channel: a.channel, ts: a.thread_ts, limit: a.limit ?? 50, cursor: a.cursor });
        return { messages: arr(r.messages).map(msg), next_cursor: next(r) };
      },
    },
    {
      name: "list_users", kind: "read", scopes: ["users:read"],
      description: "List people in the workspace with their user IDs.",
      params: { limit: limit(100), cursor },
      async run(api, a) {
        const r = await call(api, "users.list", { limit: a.limit ?? 100, cursor: a.cursor });
        return { users: arr(r.members).filter((u) => !u.deleted).map(user), next_cursor: next(r) };
      },
    },
    {
      name: "get_user", kind: "read", scopes: ["users:read"],
      description: "Get one person's profile.",
      params: { user: req("User ID, e.g. U0123456789.", { pattern: /^[UW][A-Z0-9]{6,20}$/ }) },
      run: async (api, a) => user((await call(api, "users.info", { user: a.user })).user ?? {}),
    },
    {
      name: "post_message", kind: "write", scopes: ["chat:write"],
      description: "Post a message to a channel, or reply in a thread.",
      params: { channel, text: text("Message in Slack mrkdwn.", { max: 40_000 }), thread_ts: ts("Reply in this thread.", false) },
      limits: never("text"),
      run: async (api, a) => sent(await call(api, "chat.postMessage", { channel: a.channel, text: a.text, thread_ts: a.thread_ts })),
    },
    {
      name: "update_message", kind: "write", scopes: ["chat:write"],
      description: "Edit a message this connection posted.",
      params: { channel, ts: ts("Message to edit."), text: text("New text.", { max: 4000 }) },
      limits: never("text"),
      run: async (api, a) => sent(await call(api, "chat.update", { channel: a.channel, ts: a.ts, text: a.text })),
    },
    {
      name: "add_reaction", kind: "write", scopes: ["reactions:write"],
      description: "Add an emoji reaction to a message.",
      params: { channel, ts: ts("Target message."), emoji: req("Emoji name without colons, e.g. thumbsup.", { pattern: /^[a-z0-9_+'\-:]{1,100}$/ }) },
      async run(api, a) {
        await call(api, "reactions.add", { channel: a.channel, timestamp: a.ts, name: a.emoji.replace(/^:|:$/g, "") });
        return { ok: true };
      },
    },
    {
      name: "delete_message", kind: "destructive", scopes: ["chat:write"],
      description: "Delete a message this connection posted.",
      params: { channel, ts: ts("Message to delete.") },
      run: async (api, a) => sent(await call(api, "chat.delete", { channel: a.channel, ts: a.ts })),
    },
  ],
};
