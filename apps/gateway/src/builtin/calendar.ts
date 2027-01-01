import { G } from "./gmail";
import { GUARD, ToolError, arr, cut, enc, flag, id, int, list, never, pick, req, s, text, type Api, type Args, type Service } from "./rest";

const sc = (...n: string[]) => n.map((x) => G + x);
const WRITE = sc("calendar", "calendar.events", "calendar.events.owned");
const READ = [...WRITE, ...sc("calendar.readonly", "calendar.events.readonly", "calendar.events.owned.readonly")];

const calendar_id = id("Calendar ID from list_calendars (default 'primary').", { required: false });
const event_id = id("Event ID from list_events.");
const base = (a: Args) => `/calendars/${enc(a.calendar_id ?? "primary")}/events`;
const notify = flag("Email the attendees about this change (default true).");
const updates = (a: Args) => ({ sendUpdates: a.notify === false ? "none" : "all" });

const RFC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const stamp = (d: string, required = false) => s(`${d} RFC 3339 with offset, e.g. 2027-01-31T09:00:00+09:00.`, { pattern: RFC, required });
const when = (d: string, required = false) => s(`${d} RFC 3339 time like 2027-01-31T09:00:00+09:00, or a date like 2027-01-31 for all-day events.`, { required, max: 40 });

function time(v: string, tz?: string) {
  if (DAY.test(v)) return { date: v };
  if (RFC.test(v) || (tz && RFC.test(`${v}Z`))) return { dateTime: v, ...(tz ? { timeZone: tz } : {}) };
  throw new ToolError(`"${v}" isn't a valid time. Use 2027-01-31T09:00:00+09:00 or 2027-01-31.`);
}
const at = (t: any) => t?.dateTime ?? t?.date;

const event = (e: any, full = false) => ({
  ...pick(e, "id", "status", "summary", "location", "htmlLink", "hangoutLink", "recurringEventId"),
  start: at(e.start), end: at(e.end),
  organizer: e.organizer?.email,
  attendees: arr(e.attendees).slice(0, full ? 100 : 10).map((p) => pick(p, "email", "responseStatus")),
  ...(e.description ? { description: cut(e.description, full ? 10_000 : 300) } : {}),
});

const fields = (create: boolean) => ({
  summary: s("Title.", { required: create, max: 500 }),
  start: when("Start.", create),
  end: when("End (exclusive for all-day events).", create),
  time_zone: s("IANA time zone, e.g. Asia/Tokyo.", { max: 60 }),
  description: text("Description.", { required: false, max: 8000 }),
  location: s("Location.", { max: 500 }),
  attendees: list("Attendee email addresses.", { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }),
  notify,
});
function body(a: Args) {
  const t = (v: string) => time(v, a.time_zone);
  return {
    summary: a.summary, description: a.description, location: a.location,
    start: a.start && t(a.start), end: a.end && t(a.end),
    attendees: a.attendees?.map((email: string) => ({ email })),
  };
}

const written = never("summary", "start", "end", "time_zone", "description", "location", "notify");

/** Changing an event reaches everyone already invited. */
function checkGuests(api: Api, e: any) {
  if (!api.guarded("attendees")) return;
  const guests = arr(e.attendees).filter((p) => !p.self).map((p) => p.email);
  if (e.attendeesOmitted) api.guard("attendees", []);
  if (guests.length) api.guard("attendees", guests);
}

export const calendar: Service = {
  name: "Google Calendar",
  base: "https://www.googleapis.com/calendar/v3",
  probe: (api) => api("/calendars/primary/events", { query: { maxResults: 1, fields: "kind" } }),
  tools: [
    {
      name: "list_calendars", kind: "read", scopes: sc("calendar", "calendar.readonly", "calendar.calendarlist", "calendar.calendarlist.readonly"),
      description: "List the calendars this account can see.",
      params: {},
      run: async (api) => ({ calendars: arr((await api("/users/me/calendarList", { query: { maxResults: 100 } })).items).map((c) => pick(c, "id", "summary", "summaryOverride", "accessRole", "primary", "timeZone")) }),
    },
    {
      name: "list_events", kind: "read", scopes: READ,
      description: "List or search events in a time range, soonest first. Recurring events are expanded. Defaults to the next 7 days.",
      params: {
        calendar_id, start: stamp("From (default now)."), end: stamp("Until (default 7 days after start)."),
        query: s("Free-text search.", { max: 300 }),
        limit: int("Maximum events (default 25).", 1, 100),
        page_token: s("next_page_token from a previous result."),
      },
      limits: never("start", "end"),
      async run(api, a) {
        const from = a.start ?? new Date().toISOString();
        const to = a.end ?? new Date(Date.parse(from) + 7 * 86400_000).toISOString();
        const r = await api(base(a), { query: { timeMin: from, timeMax: to, q: a.query, maxResults: a.limit ?? 25, pageToken: a.page_token, singleEvents: true, orderBy: "startTime" } });
        return { time_zone: r.timeZone, events: arr(r.items).map((e) => event(e)), next_page_token: r.nextPageToken };
      },
    },
    {
      name: "get_event", kind: "read", scopes: READ,
      description: "Get one event with its full description and attendees.",
      params: { calendar_id, event_id },
      run: async (api, a) => event(await api(`${base(a)}/${enc(a.event_id)}`), true),
    },
    {
      name: "find_free_busy", kind: "read", scopes: sc("calendar", "calendar.readonly", "calendar.freebusy", "calendar.events.freebusy"),
      description: "Get busy intervals for one or more calendars or people, to find a free time.",
      params: {
        start: stamp("From.", true), end: stamp("Until.", true),
        calendars: list("Calendar IDs or email addresses (default 'primary').", { max: 20 }),
      },
      limits: { calendar_id: GUARD, ...never("start", "end") },
      async run(api, a) {
        const ids: string[] = a.calendars ?? ["primary"];
        api.guard("calendar_id", ids);
        const r = await api("/freeBusy", { json: { timeMin: a.start, timeMax: a.end, items: ids.map((c) => ({ id: c })) } });
        return { calendars: r.calendars ?? {} };
      },
    },
    {
      name: "create_event", kind: "write", scopes: WRITE,
      description: "Create a calendar event, optionally inviting attendees.",
      params: { calendar_id, ...fields(true) }, limits: written,
      run: async (api, a) => event(await api(base(a), { query: updates(a), json: body(a) }), true),
    },
    {
      name: "update_event", kind: "write", scopes: WRITE,
      description: "Change fields of an event. Omitted fields stay. 'attendees' replaces the whole guest list.",
      params: { calendar_id, event_id, ...fields(false) }, limits: { ...written, attendees: GUARD },
      async run(api, a) {
        const path = `${base(a)}/${enc(a.event_id)}`;
        const patch: Record<string, any> = body(a);
        if (!Object.values(patch).some((v) => v !== undefined)) throw new ToolError("Give at least one field to change.");
        if (patch.attendees || api.guarded("attendees")) {
          const e = await api(path);
          checkGuests(api, e);
          const before = arr(e.attendees);
          if (patch.attendees) patch.attendees = patch.attendees.map((p: any) => before.find((b) => String(b.email).toLowerCase() === p.email.toLowerCase()) ?? p);
        }
        return event(await api(path, { method: "PATCH", query: updates(a), json: patch }), true);
      },
    },
    {
      name: "respond_to_event", kind: "write", scopes: WRITE,
      description: "Accept, decline or tentatively accept an invitation.",
      params: { calendar_id, event_id, response: req("Your answer.", { enum: ["accepted", "declined", "tentative"] }) },
      async run(api, a) {
        const path = `${base(a)}/${enc(a.event_id)}`;
        const attendees = arr((await api(path)).attendees);
        const me = attendees.find((p) => p.self);
        if (!me) throw new ToolError("You aren't an attendee of that event.");
        me.responseStatus = a.response;
        return event(await api(path, { method: "PATCH", query: { sendUpdates: "all" }, json: { attendees } }), true);
      },
    },
    {
      name: "delete_event", kind: "destructive", scopes: WRITE,
      description: "Delete an event. For events you organize this cancels it for everyone.",
      params: { calendar_id, event_id, notify }, limits: { ...never("notify"), attendees: GUARD },
      async run(api, a) {
        if (api.guarded("attendees")) checkGuests(api, await api(`${base(a)}/${enc(a.event_id)}`));
        await api(`${base(a)}/${enc(a.event_id)}`, { method: "DELETE", query: updates(a) });
        return { deleted: a.event_id };
      },
    },
  ],
};
