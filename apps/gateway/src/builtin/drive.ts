import { G } from "./gmail";
import { GUARD, ToolError, arr, cut, enc, id, int, never, pick, req, s, text, type Api, type Service } from "./rest";

const sc = (...n: string[]) => n.map((x) => G + x);
const CONTENT = sc("drive", "drive.readonly", "drive.file");
const META = [...CONTENT, ...sc("drive.metadata", "drive.metadata.readonly")];
const CREATE = sc("drive", "drive.file");
const EDIT = sc("drive", "drive.file", "drive.metadata");

const FIELDS = "id,name,mimeType,modifiedTime,size,webViewLink,parents,owners(emailAddress)";
const ALL = { supportsAllDrives: true };
const file = (f: any) => ({ ...pick(f, "id", "name", "mimeType", "modifiedTime", "size", "webViewLink", "parents"), owner: f.owners?.[0]?.emailAddress });
const quote = (v: string) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const file_id = id("File ID from search_files.");
const folder_id = id("Folder ID.", { required: false });

const APPS = "application/vnd.google-apps.";
const EXPORT: Record<string, string> = { [`${APPS}document`]: "text/plain", [`${APPS}spreadsheet`]: "text/csv", [`${APPS}presentation`]: "text/plain" };
const inFolder = { folder_id: GUARD };

/** Under a folder limit, the file itself must sit directly in an allowed folder. */
async function checkFolder(api: Api, fileId: string) {
  if (!api.guarded("folder_id")) return;
  const f = await api(`/drive/v3/files/${enc(fileId)}`, { query: { ...ALL, fields: "parents,mimeType" } });
  let parents: unknown[] = f.mimeType === `${APPS}shortcut` ? [] : arr(f.parents);
  // "root" is an alias; files report the real ID.
  if (parents.some((p) => !api.allows("folder_id", p)) && api.allows("folder_id", "root")) {
    const root = (await api("/drive/v3/files/root", { query: { fields: "id" } })).id;
    parents = parents.map((p) => (root && p === root ? "root" : p));
  }
  api.guard("folder_id", parents);
}

const textual = (m: string) => m.startsWith("text/") || /^application\/(json|xml|javascript|x-yaml|yaml|x-sh|sql|csv|.*\+(json|xml))$/.test(m);

export const drive: Service = {
  name: "Google Drive",
  base: "https://www.googleapis.com",
  probe: (api) => api("/drive/v3/about", { query: { fields: "user(emailAddress)" } }),
  tools: [
    {
      name: "search_files", kind: "read", scopes: META,
      description: "Find files and folders in Google Drive by text, folder or type. Without text, lists the most recently changed.",
      params: {
        query: s("Words in the file name or content.", { max: 300 }),
        folder_id: id("Only direct children of this folder. 'root' is My Drive.", { required: false }),
        type: s("Only this kind of file.", { enum: ["document", "spreadsheet", "presentation", "folder", "pdf"] }),
        limit: int("Maximum files (default 20).", 1, 100),
        page_token: s("next_page_token from a previous result."),
      },
      async run(api, a) {
        const q = ["trashed = false"];
        if (a.query) q.push(`fullText contains ${quote(a.query)}`);
        if (a.folder_id) q.push(`${quote(a.folder_id)} in parents`);
        if (a.type) q.push(`mimeType = ${quote(a.type === "pdf" ? "application/pdf" : APPS + a.type)}`);
        const r = await api("/drive/v3/files", {
          query: { ...ALL, includeItemsFromAllDrives: true, q: q.join(" and "), pageSize: a.limit ?? 20, pageToken: a.page_token, orderBy: a.query ? undefined : "modifiedTime desc", fields: `nextPageToken,files(${FIELDS})` },
        });
        return { files: arr(r.files).map(file), next_page_token: r.nextPageToken };
      },
    },
    {
      name: "get_file", kind: "read", scopes: META,
      description: "Get a file's metadata: name, type, owner, folder and link.",
      params: { file_id }, limits: inFolder,
      async run(api, a) {
        await checkFolder(api, a.file_id);
        return file(await api(`/drive/v3/files/${enc(a.file_id)}`, { query: { ...ALL, fields: FIELDS } }));
      },
    },
    {
      name: "read_file", kind: "read", scopes: CONTENT,
      description: "Read a file as text. Google Docs and Slides come back as plain text, Sheets as CSV of the first sheet. PDFs and other binary files aren't supported.",
      params: { file_id }, limits: inFolder,
      async run(api, a) {
        await checkFolder(api, a.file_id);
        const path = `/drive/v3/files/${enc(a.file_id)}`;
        const f = await api(path, { query: { ...ALL, fields: "id,name,mimeType,size" } });
        const type = String(f.mimeType ?? "");
        let content: string;
        if (EXPORT[type]) content = await api(`${path}/export`, { query: { mimeType: EXPORT[type] }, raw: true });
        else if (textual(type)) {
          if (Number(f.size) > 2_000_000) throw new ToolError("That file is too large to read here (over 2 MB).");
          content = await api(path, { query: { ...ALL, alt: "media" }, raw: true });
        } else throw new ToolError(`Files of type ${type} can't be read as text.`);
        return { id: f.id, name: f.name, mimeType: type, content: cut(content) };
      },
    },
    {
      name: "create_file", kind: "write", scopes: CREATE,
      description: "Create a text file or a Google Doc from plain text.",
      params: {
        name: req("File name.", { max: 300 }),
        content: text("Text content.", { max: 500_000 }),
        format: s("Kind of file (default 'document').", { enum: ["document", "text", "markdown", "csv"] }),
        folder_id,
      },
      limits: never("name", "content", "format"),
      async run(api, a) {
        const media = a.format === "csv" ? "text/csv" : a.format === "markdown" ? "text/markdown" : "text/plain";
        const meta = { name: a.name, mimeType: !a.format || a.format === "document" ? `${APPS}document` : media, ...(a.folder_id ? { parents: [a.folder_id] } : {}) };
        const b = `nkg${crypto.randomUUID()}`;
        const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${media}; charset=UTF-8\r\n\r\n${a.content}\r\n--${b}--`;
        return file(await api("/upload/drive/v3/files", { query: { ...ALL, uploadType: "multipart", fields: FIELDS }, body, headers: { "content-type": `multipart/related; boundary=${b}` } }));
      },
    },
    {
      name: "create_folder", kind: "write", scopes: CREATE,
      description: "Create a folder.",
      params: { name: req("Folder name.", { max: 300 }), folder_id: id("Parent folder ID.", { required: false }) },
      limits: never("name"),
      run: async (api, a) => file(await api("/drive/v3/files", { query: { ...ALL, fields: FIELDS }, json: { name: a.name, mimeType: `${APPS}folder`, ...(a.folder_id ? { parents: [a.folder_id] } : {}) } })),
    },
    {
      name: "replace_file_content", kind: "destructive", scopes: CREATE,
      description: "Overwrite the whole content of a text file or Google Doc.",
      params: { file_id, content: text("New full content.", { max: 500_000 }) }, limits: { ...inFolder, ...never("content") },
      async run(api, a) {
        await checkFolder(api, a.file_id);
        const f = await api(`/drive/v3/files/${enc(a.file_id)}`, { query: { ...ALL, fields: "mimeType" } });
        const type = String(f.mimeType ?? "");
        if (type !== `${APPS}document` && !textual(type)) throw new ToolError(`Files of type ${type} can't be overwritten with text.`);
        return file(await api(`/upload/drive/v3/files/${enc(a.file_id)}`, {
          method: "PATCH", query: { ...ALL, uploadType: "media", fields: FIELDS }, body: a.content,
          headers: { "content-type": `${textual(type) ? type : "text/plain"}; charset=UTF-8` },
        }));
      },
    },
    {
      name: "update_file", kind: "write", scopes: EDIT,
      description: "Rename a file or move it to another folder.",
      params: { file_id, name: s("New name.", { max: 300 }), folder_id: id("Folder to move the file into.", { required: false }) },
      // folder_id is the destination here, so where the file comes from is checked too.
      limits: { ...inFolder, ...never("name") },
      async run(api, a) {
        if (!a.name && !a.folder_id) throw new ToolError("Give a new name or folder_id.");
        await checkFolder(api, a.file_id);
        const path = `/drive/v3/files/${enc(a.file_id)}`;
        const query: Record<string, unknown> = { ...ALL, fields: FIELDS };
        if (a.folder_id) {
          const f = await api(path, { query: { ...ALL, fields: "parents" } });
          Object.assign(query, { addParents: a.folder_id, removeParents: arr(f.parents).join(",") || undefined });
        }
        return file(await api(path, { method: "PATCH", query, json: a.name ? { name: a.name } : {} }));
      },
    },
    {
      name: "share_file", kind: "destructive", scopes: CREATE,
      description: "Give another person access to a file or folder. Google emails them.",
      params: {
        file_id,
        email: req("Email address of the person.", { max: 300, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }),
        role: req("Access level.", { enum: ["reader", "commenter", "writer"] }),
      },
      limits: inFolder,
      async run(api, a) {
        await checkFolder(api, a.file_id);
        return pick(await api(`/drive/v3/files/${enc(a.file_id)}/permissions`, {
          query: { ...ALL, sendNotificationEmail: true, fields: "id,role,emailAddress" }, json: { type: "user", role: a.role, emailAddress: a.email },
        }), "id", "role", "emailAddress");
      },
    },
    {
      name: "trash_file", kind: "destructive", scopes: CREATE,
      description: "Move a file or folder to the trash.",
      params: { file_id }, limits: inFolder,
      async run(api, a) {
        await checkFolder(api, a.file_id);
        return pick(await api(`/drive/v3/files/${enc(a.file_id)}`, { method: "PATCH", query: { ...ALL, fields: "id,name,trashed" }, json: { trashed: true } }), "id", "name", "trashed");
      },
    },
  ],
};
