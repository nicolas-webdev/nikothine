import { GUARD_GIVEN, ToolError, arr, never, cut, enc, flag, int, list, pick, req, s, text, type Api, type Args, type Service } from "./rest";

const repo = req("Repository as owner/name, e.g. octocat/hello-world.", { max: 200, pattern: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/ });
const number = int("Issue or pull request number.", 1, 1e9, { required: true });
const limit = int("Maximum results (default 20).", 1, 100);
const page = int("Page number, from 1.", 1, 1000);
const state = s("Which to list (default open).", { enum: ["open", "closed", "all"] });
// On writes these are new values, not the thing being changed.
const edited = never("title", "body", "state", "labels", "assignees", "draft");
const R = (a: Args) => `/repos/${a.repo.split("/").map(enc).join("/")}`;
const pg = (a: Args) => ({ per_page: a.limit ?? 20, page: a.page });

const repoView = (r: any) => ({ ...pick(r, "full_name", "description", "private", "default_branch", "language", "updated_at", "html_url", "open_issues_count") });
const issue = (i: any, max = 300) => ({
  ...pick(i, "number", "title", "state", "draft", "merged", "comments", "created_at", "updated_at", "html_url"),
  author: i.user?.login,
  labels: arr(i.labels).map((l) => l.name ?? l),
  assignees: arr(i.assignees).map((u) => u.login),
  ...(i.pull_request ? { pull_request: true } : {}),
  ...(i.head ? { head: i.head.ref, base: i.base?.ref } : {}),
  ...(i.body ? { body: cut(i.body, max) } : {}),
});
const comment = (c: any) => ({ ...pick(c, "id", "created_at", "html_url", "path", "state"), author: c.user?.login, body: cut(c.body ?? "", 5000) });

const repos = (api: Api, a: Args) =>
  api.subject === "app"
    ? api("/installation/repositories", { query: pg(a) }).then((r) => arr(r.repositories))
    : api("/user/repos", { query: { ...pg(a), sort: "updated" } }).then(arr);

export const github: Service = {
  name: "GitHub",
  base: "https://api.github.com",
  headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
  probe: (api) => repos(api, { limit: 1 }),
  tools: [
    {
      name: "list_repositories", kind: "read",
      description: "List repositories this connection can access.",
      params: { limit, page },
      run: async (api, a) => ({ repositories: (await repos(api, a)).map(repoView) }),
    },
    {
      name: "search_issues", kind: "read",
      description: "Search issues and pull requests, most recently updated first.",
      params: { repo: { ...repo, required: false }, query: req("GitHub search, e.g. 'is:pr is:open label:bug'.", { max: 250 }), limit, page },
      async run(api, a) {
        // Other scope qualifiers would widen a search the owner may have limited to one repository.
        if (a.repo && /(^|[\s("'-])(repo|org|user|owner|enterprise):|\bOR\b/i.test(a.query)) throw new ToolError("With 'repo' set, leave repo:, org:, user: and OR out of the query.");
        const r = await api("/search/issues", { query: { ...pg(a), q: a.repo ? `repo:${a.repo} ${a.query}` : a.query, sort: "updated" } });
        const items = arr(r.items).filter((i) => !a.repo || String(i.repository_url ?? "").toLowerCase().endsWith(`/repos/${a.repo.toLowerCase()}`));
        return { total: r.total_count, items: items.map((i) => ({ repo: String(i.repository_url ?? "").split("/repos/")[1], ...issue(i) })) };
      },
    },
    {
      name: "list_issues", kind: "read",
      description: "List issues in a repository (pull requests excluded).",
      params: { repo, state, labels: s("Comma-separated label names."), limit, page },
      run: async (api, a) => ({ issues: arr(await api(`${R(a)}/issues`, { query: { ...pg(a), state: a.state, labels: a.labels } })).filter((i) => !i.pull_request).map((i) => issue(i)) }),
    },
    {
      name: "get_issue", kind: "read",
      description: "Get an issue or pull request with its full body and first 50 comments.",
      params: { repo, number },
      async run(api, a) {
        const path = `${R(a)}/issues/${a.number}`;
        const [i, c] = await Promise.all([api(path), api(`${path}/comments`, { query: { per_page: 50 } })]);
        return { ...issue(i, 30_000), comments: arr(c).map(comment) };
      },
    },
    {
      name: "list_pull_requests", kind: "read",
      description: "List pull requests in a repository.",
      params: { repo, state, limit, page },
      run: async (api, a) => ({ pull_requests: arr(await api(`${R(a)}/pulls`, { query: { ...pg(a), state: a.state } })).map((p) => issue(p)) }),
    },
    {
      name: "get_pull_request", kind: "read",
      description: "Get a pull request with its branches, mergeability, changed files and reviews.",
      params: { repo, number, include_diff: flag("Include each file's patch.") },
      async run(api, a) {
        const path = `${R(a)}/pulls/${a.number}`;
        const [p, files, reviews] = await Promise.all([api(path), api(`${path}/files`, { query: { per_page: 100 } }), api(`${path}/reviews`, { query: { per_page: 50 } })]);
        return {
          ...issue(p, 30_000), ...pick(p, "mergeable", "mergeable_state", "additions", "deletions", "changed_files"), head_sha: p.head?.sha,
          files: arr(files).map((f) => ({ ...pick(f, "filename", "status", "additions", "deletions"), ...(a.include_diff ? { patch: cut(f.patch, 5000) } : {}) })),
          reviews: arr(reviews).map(comment),
        };
      },
    },
    {
      name: "get_file", kind: "read",
      description: "Read a text file from a repository, or list a directory.",
      params: { repo, path: s("Path in the repository. Empty for the root.", { max: 1000 }), ref: s("Branch, tag or commit (default branch if omitted).", { max: 250 }) },
      async run(api, a) {
        const path = String(a.path ?? "").split("/").filter(Boolean).map(enc).join("/");
        const r = await api(`${R(a)}/contents/${path}`, { query: { ref: a.ref } });
        if (Array.isArray(r)) return { entries: r.map((e) => pick(e, "path", "type", "size")) };
        if (r.type !== "file" || r.encoding !== "base64") throw new ToolError("That path isn't a readable file (files over 1 MB aren't supported).");
        const buf = Buffer.from(r.content ?? "", "base64");
        if (buf.includes(0)) throw new ToolError("That is a binary file.");
        return { ...pick(r, "path", "sha", "size", "html_url"), content: cut(buf.toString("utf8")) };
      },
    },
    {
      name: "list_commits", kind: "read",
      description: "List recent commits on a branch.",
      params: { repo, ref: s("Branch or commit to start from.", { max: 250 }), path: s("Only commits touching this path.", { max: 1000 }), limit },
      run: async (api, a) => ({
        commits: arr(await api(`${R(a)}/commits`, { query: { ...pg(a), sha: a.ref, path: a.path } })).map((c) => ({
          sha: c.sha, author: c.author?.login ?? c.commit?.author?.name, date: c.commit?.author?.date, message: cut(c.commit?.message, 500),
        })),
      }),
    },
    {
      name: "list_workflow_runs", kind: "read",
      description: "List recent GitHub Actions runs with status and conclusion.",
      params: { repo, branch: s("Only this branch.", { max: 250 }), limit },
      run: async (api, a) => ({
        runs: arr((await api(`${R(a)}/actions/runs`, { query: { ...pg(a), branch: a.branch } })).workflow_runs)
          .map((r) => pick(r, "id", "name", "display_title", "head_branch", "status", "conclusion", "created_at", "html_url")),
      }),
    },
    {
      name: "create_issue", kind: "write",
      description: "Open a new issue.",
      params: { repo, title: req("Title.", { max: 256 }), body: text("Markdown body.", { required: false }), labels: list("Label names."), assignees: list("GitHub usernames.") },
      limits: edited,
      run: async (api, a) => issue(await api(`${R(a)}/issues`, { json: { title: a.title, body: a.body, labels: a.labels, assignees: a.assignees } })),
    },
    {
      name: "update_issue", kind: "write",
      description: "Edit, close or reopen an issue or pull request. 'labels' replaces all labels.",
      params: {
        repo, number, title: s("New title.", { max: 256 }), body: text("New Markdown body.", { required: false }),
        state: s("New state.", { enum: ["open", "closed"] }), labels: list("Label names."),
      },
      limits: edited,
      run: async (api, a) => issue(await api(`${R(a)}/issues/${a.number}`, { method: "PATCH", json: { title: a.title, body: a.body, state: a.state, labels: a.labels } })),
    },
    {
      name: "add_comment", kind: "write",
      description: "Comment on an issue or pull request.",
      params: { repo, number, body: text("Markdown comment.") },
      limits: edited,
      run: async (api, a) => comment(await api(`${R(a)}/issues/${a.number}/comments`, { json: { body: a.body } })),
    },
    {
      name: "create_pull_request", kind: "write",
      description: "Open a pull request from an existing branch.",
      params: {
        repo, title: req("Title.", { max: 256 }), head: req("Branch with the changes.", { max: 250 }), base: req("Branch to merge into.", { max: 250 }),
        body: text("Markdown description.", { required: false }), draft: flag("Open as a draft."),
      },
      limits: { ...edited, repo: GUARD_GIVEN },
      async run(api, a) {
        // "owner:branch" pulls in a branch of another repository.
        if (api.guarded("repo") && a.head.includes(":")) throw new ToolError('Blocked by the gateway: under a limit on "repo", head must be a branch of the same repository.');
        return issue(await api(`${R(a)}/pulls`, { json: { title: a.title, head: a.head, base: a.base, body: a.body, draft: a.draft } }));
      },
    },
    {
      name: "merge_pull_request", kind: "destructive",
      description: "Merge a pull request into its base branch.",
      params: { repo, number, method: s("Merge method (default merge).", { enum: ["merge", "squash", "rebase"] }) },
      // Branch limits apply to the branches this pull request joins.
      limits: { base: { guard: true, optional: true }, head: { guard: true, optional: true } },
      async run(api, a) {
        const path = `${R(a)}/pulls/${a.number}`;
        let sha: string | undefined;
        if (api.guarded("base") || api.guarded("head")) {
          const p = await api(path);
          api.guard("base", [p.base?.ref]);
          const same = String(p.head?.repo?.full_name ?? "").toLowerCase() === a.repo.toLowerCase();
          api.guard("head", same ? [p.head?.ref] : []);
          sha = p.head?.sha;
        }
        return pick(await api(`${path}/merge`, { method: "PUT", json: { merge_method: a.method, sha } }), "merged", "sha", "message");
      },
    },
  ],
};
