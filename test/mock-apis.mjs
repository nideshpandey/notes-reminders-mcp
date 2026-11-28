// Fake Todoist, Notion and Microsoft (login + Graph: To Do, OneNote) APIs for local testing.
// Usage: node test/mock-apis.mjs   (listens on :9911)
import express from "express";

const app = express();
app.use(express.json());
app.use(express.text({ type: "text/html" }));
app.use(express.urlencoded({ extended: false }));
const log = [];
app.use((req, _res, next) => {
  log.push({ method: req.method, path: req.path, query: req.query, body: req.body });
  next();
});

// ---------------- Todoist (api/v1)
const now = new Date().toISOString();
const project = (id, name, inbox = false) => ({
  id, name, color: "charcoal", child_order: 1, created_at: now, updated_at: now, is_archived: false,
  is_deleted: false, is_favorite: false, is_frozen: false, view_style: "list", default_order: 0,
  description: "", is_collapsed: false, is_shared: false, can_assign_tasks: false, parent_id: null,
  inbox_project: inbox,
});
const projects = [project("p-inbox", "Inbox", true), project("p-personal", "Personal"), project("p-work", "Work")];
const tasks = [];

function makeTask(body) {
  const id = `t-${tasks.length + 1}`;
  let due = null;
  if (body.due_datetime) due = { is_recurring: false, string: body.due_datetime, date: body.due_datetime.slice(0, 10), datetime: body.due_datetime, timezone: null, lang: "en" };
  else if (body.due_date) due = { is_recurring: false, string: body.due_date, date: body.due_date, datetime: null, timezone: null, lang: "en" };
  else if (body.due_string) due = { is_recurring: /every/i.test(body.due_string), string: body.due_string, date: "2026-10-27", datetime: "2026-10-27T12:15:00Z", timezone: "Asia/Kathmandu", lang: "en" };
  return {
    id, user_id: "u1", project_id: body.project_id ?? "p-inbox", section_id: null, parent_id: null,
    added_by_uid: "u1", assigned_by_uid: null, responsible_uid: null, labels: body.labels ?? [], deadline: null,
    duration: null, checked: false, is_deleted: false, added_at: now, completed_at: null, completed_by_uid: null,
    updated_at: now, due, priority: body.priority ?? 1, child_order: 1, content: body.content,
    description: body.description ?? "", note_count: 0, day_order: -1, is_collapsed: false,
  };
}

app.get("/api/v1/projects", (_req, res) => res.json({ results: projects, next_cursor: null }));
app.post("/api/v1/tasks", (req, res) => {
  if (!req.headers.authorization?.startsWith("Bearer ")) return res.status(401).end();
  const t = makeTask(req.body);
  tasks.push(t);
  res.json(t);
});
app.get("/api/v1/tasks/filter", (_req, res) => res.json({ results: tasks.filter((t) => !t.checked), next_cursor: null }));
app.post("/api/v1/tasks/:id/close", (req, res) => {
  const t = tasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: "not found" });
  t.checked = true;
  res.status(204).end();
});

// ---------------- Notion (v1)
const pages = [
  { object: "page", id: "page-notes-inbox", url: "https://www.notion.so/page-notes-inbox", properties: { title: { type: "title", title: [{ plain_text: "Notes Inbox" }] } } },
  { object: "page", id: "page-recipes", url: "https://www.notion.so/page-recipes", properties: { title: { type: "title", title: [{ plain_text: "Recipes" }] } } },
];
const appended = {};

app.post("/v1/search", (req, res) => {
  const q = (req.body.query ?? "").toLowerCase();
  const results = pages.filter((p) => p.properties.title.title.map((t) => t.plain_text).join("").toLowerCase().includes(q));
  res.json({ object: "list", results, next_cursor: null, has_more: false });
});
app.post("/v1/pages", (req, res) => {
  const id = `page-${pages.length + 1}`;
  const title = req.body.properties.title.title.map((t) => t.text.content).join("");
  const page = { object: "page", id, url: `https://www.notion.so/${id}`, parent: req.body.parent, properties: { title: { type: "title", title: [{ plain_text: title }] } } };
  pages.push(page);
  appended[id] = req.body.children?.length ?? 0;
  res.json(page);
});
app.patch("/v1/blocks/:id/children", (req, res) => {
  appended[req.params.id] = (appended[req.params.id] ?? 0) + req.body.children.length;
  res.json({ object: "list", results: [] });
});


// ---------------- Microsoft login (device code + refresh)
let pendingPolls = 0;
const issued = new Set();
let tokenN = 0;
const issue = () => {
  tokenN++;
  const at = `at${tokenN}`;
  issued.add(at);
  return { token_type: "Bearer", access_token: at, refresh_token: `rt${tokenN}`, expires_in: 3600, scope: "Tasks.ReadWrite Notes.ReadWrite" };
};
app.post("/mslogin/:tenant/oauth2/v2.0/devicecode", (req, res) => {
  if (!req.body.client_id) return res.status(400).json({ error: "invalid_request" });
  pendingPolls = 1;
  res.json({ device_code: "dc1", user_code: "ABCD-1234", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 1 });
});
app.post("/mslogin/:tenant/oauth2/v2.0/token", (req, res) => {
  const b = req.body;
  if (b.grant_type === "urn:ietf:params:oauth:grant-type:device_code") {
    if (pendingPolls-- > 0) return res.status(400).json({ error: "authorization_pending" });
    return res.json(issue());
  }
  if (b.grant_type === "refresh_token") {
    if (!/^rt\d+$/.test(b.refresh_token)) return res.status(400).json({ error: "invalid_grant" });
    return res.json(issue());
  }
  res.status(400).json({ error: "unsupported_grant_type" });
});

// ---------------- Microsoft Graph
const BASE = "http://127.0.0.1:9911/v1.0";
app.use("/v1.0", (req, res, next) => {
  const tok = req.headers.authorization?.replace("Bearer ", "");
  if (!issued.has(tok)) return res.status(401).json({ error: { code: "InvalidAuthenticationToken", message: "Access token has expired" } });
  next();
});
app.get("/v1.0/me", (_req, res) => res.json({ displayName: "Test User", userPrincipalName: "test@outlook.com" }));

const todoLists = [
  { id: "L-tasks", displayName: "Tasks", wellknownListName: "defaultList" },
  { id: "L-shop", displayName: "Shopping", wellknownListName: "none" },
];
const todoTasks = []; // {listId, task}
app.get("/v1.0/me/todo/lists", (req, res) => {
  // two pages, to exercise @odata.nextLink
  if (req.query.page === "2") return res.json({ value: [todoLists[1]] });
  res.json({ value: [todoLists[0]], "@odata.nextLink": `${BASE}/me/todo/lists?page=2` });
});
app.post("/v1.0/me/todo/lists/:lid/tasks", (req, res) => {
  if (!todoLists.some((l) => l.id === req.params.lid)) return res.status(404).json({ error: { message: "list not found" } });
  if (req.body.recurrence && !req.body.dueDateTime) return res.status(400).json({ error: { message: "recurrence needs dueDateTime" } });
  const task = { id: `T${todoTasks.length + 1}==`, status: "notStarted", ...req.body };
  todoTasks.push({ listId: req.params.lid, task });
  res.status(201).json(task);
});
app.get("/v1.0/me/todo/lists/:lid/tasks", (req, res) => {
  const f = req.query["$filter"];
  let v = todoTasks.filter((x) => x.listId === req.params.lid).map((x) => x.task);
  if (f === "status ne 'completed'") v = v.filter((t) => t.status !== "completed");
  res.json({ value: v });
});
app.patch("/v1.0/me/todo/lists/:lid/tasks/:tid", (req, res) => {
  const x = todoTasks.find((y) => y.listId === req.params.lid && y.task.id === req.params.tid);
  if (!x) return res.status(404).json({ error: { code: "ErrorItemNotFound", message: "The specified object was not found in the store." } });
  Object.assign(x.task, req.body);
  res.json(x.task);
});

const sections = [
  { id: "S-quick", displayName: "Quick Notes", parentNotebook: { displayName: "Personal" } },
  { id: "S-meet", displayName: "Meetings", parentNotebook: { displayName: "Work" } },
];
const onPages = [];
app.get("/v1.0/me/onenote/sections", (_req, res) => res.json({ value: sections }));
const makePage = (sectionId, html) => {
  const raw = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "Untitled";
  const title = raw.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const id = `P${onPages.length + 1}`;
  const page = { id, title, links: { oneNoteWebUrl: { href: `https://onedrive.live.com/onenote/${id}` } }, parentSection: { displayName: sections.find((s) => s.id === sectionId)?.displayName }, html };
  onPages.push(page);
  return page;
};
app.post("/v1.0/me/onenote/sections/:sid/pages", (req, res) => {
  if (!req.is("text/html")) return res.status(415).json({ error: { message: "need text/html" } });
  if (!sections.some((s) => s.id === req.params.sid)) return res.status(404).json({ error: { message: "section not found" } });
  const { html, ...page } = makePage(req.params.sid, req.body);
  res.status(201).json(page);
});
app.post("/v1.0/me/onenote/pages", (req, res) => {
  const { html, ...page } = makePage("S-quick", req.body);
  res.status(201).json(page);
});
app.get("/v1.0/me/onenote/pages", (req, res) => {
  const m = String(req.query["$filter"] ?? "").match(/contains\(tolower\(title\),'(.*)'\)/);
  const q = m ? m[1].replace(/''/g, "'") : "";
  res.json({ value: onPages.filter((p) => p.title.toLowerCase().includes(q)).map(({ html, ...p }) => p) });
});

app.get("/_ms", (_req, res) => res.json({ todoTasks, onPages }));
app.get("/_log", (_req, res) => res.json({ log, appended }));
app.listen(9911, "127.0.0.1", () => console.log("mock APIs on :9911"));
