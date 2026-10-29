// Fake Todoist + Notion APIs for local testing (no real accounts needed).
// Usage: node test/mock-apis.mjs   (listens on :9911)
import express from "express";

const app = express();
app.use(express.json());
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


app.get("/_log", (_req, res) => res.json({ log, appended }));
app.listen(9911, "127.0.0.1", () => console.log("mock APIs on :9911"));
