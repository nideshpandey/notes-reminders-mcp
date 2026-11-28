// End-to-end test across all apps, run against test/mock-apis.mjs.
// Usage: MCP_URL=http://127.0.0.1:8787/mcp/<secret> node test/smoke-all.mjs [phase]
//   phase "before-login": Microsoft apps must NOT be listed yet
//   phase "all" (default): every app must work
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_URL ?? "http://127.0.0.1:8787/mcp";
const phase = process.argv[2] ?? "all";
const client = new Client({ name: "smoke-all", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

let failures = 0;
const text = (r) => r.content.map((c) => c.text).join("\n");
async function check(label, name, args, { error = false, includes = [], excludes = [] } = {}) {
  const r = await client.callTool({ name, arguments: args });
  const t = text(r);
  const problems = [];
  if (Boolean(r.isError) !== error) problems.push(`expected isError=${error}`);
  for (const s of includes) if (!t.includes(s)) problems.push(`missing "${s}"`);
  for (const s of excludes) if (t.includes(s)) problems.push(`unexpected "${s}"`);
  console.log(`${problems.length ? "✗" : "✓"} ${label}${problems.length ? "  → " + problems.join("; ") : ""}`);
  if (problems.length || process.env.VERBOSE) console.log("   " + t.replace(/\n/g, "\n   "));
  failures += problems.length ? 1 : 0;
  return t;
}

if (phase === "before-login") {
  await check("list_apps shows Microsoft not set up", "list_apps", {}, { includes: ["Not set up", "Microsoft To Do: run on the server: npm run login microsoft", "Obsidian (obsidian)"] });
  await check("asking for To Do before login explains setup", "create_reminder", { title: "x", app: "todoist" }, {});
} else {
  // ---- discovery
  const { tools } = await client.listTools();
  const cr = tools.find((t) => t.name === "create_reminder");
  const appEnum = cr.inputSchema.properties.app.enum;
  console.log("reminder apps:", appEnum.join(", "));
  if (!appEnum.includes("microsoft_todo")) { console.log("✗ microsoft_todo missing from tool schema (should appear without restart)"); failures++; }

  await check("list_apps", "list_apps", {}, {
    includes: ["Microsoft To Do (microsoft_todo) — lists: Tasks, Shopping", "OneNote (onenote) — folders: Personal/Quick Notes, Work/Meetings", "Obsidian (obsidian) — folders:"],
    excludes: ["Not set up"],
  });

  // ---- Microsoft To Do
  await check("To Do: timed reminder", "create_reminder", { title: "Call mom", due: "tomorrow at 6pm", app: "microsoft_todo" }, { includes: ["Microsoft To Do", "18:00", "List: Tasks"] });
  await check("To Do: list + urgent + notes", "create_reminder", { title: "Buy rice", due: "in 3 days at 10am", list: "shopping", priority: 4, notes: "5kg basmati", app: "microsoft_todo" }, { includes: ["List: Shopping", "10:00"] });
  await check("To Do: recurring", "create_reminder", { title: "Water plants", due: "every Monday 9am", app: "microsoft_todo" }, { includes: ["repeats weekly on monday", "09:00"] });
  await check("To Do: date only warns no alert", "create_reminder", { title: "Renew passport", due: "2026-12-15", app: "microsoft_todo" }, { includes: ["Dec 15, 2026", "no alert"] });
  await check("To Do: no due", "create_reminder", { title: "Someday idea", app: "microsoft_todo" }, { includes: ["Due: (none)"] });
  await check("To Do: unknown list", "create_reminder", { title: "x", list: "Nope", app: "microsoft_todo" }, { error: true, includes: ["Available lists: Tasks, Shopping"] });
  await check("To Do: bad date", "create_reminder", { title: "x", due: "whenever-ish", app: "microsoft_todo" }, { error: true, includes: ["Could not understand"] });
  const listed = await check("To Do: upcoming", "list_reminders", { app: "microsoft_todo" }, { includes: ["Call mom", "Buy rice", "Water plants"], excludes: ["Someday idea"] });
  await check("To Do: list by list name", "list_reminders", { app: "microsoft_todo", query: "Shopping" }, { includes: ["Buy rice"], excludes: ["Call mom"] });
  await check("To Do: keyword", "list_reminders", { app: "microsoft_todo", query: "basmati" }, { includes: ["Buy rice"], excludes: ["Call mom"] });
  await check("To Do: all", "list_reminders", { app: "microsoft_todo", query: "all" }, { includes: ["Someday idea"] });
  const id = listed.match(/Call mom.*\(id: ([^)]+)\)/)[1];
  await check("To Do: complete (composite id)", "complete_reminder", { id, app: "microsoft_todo" }, { includes: ["complete"] });
  await check("To Do: complete (bare task id)", "complete_reminder", { id: "T2==", app: "microsoft_todo" }, { includes: ["complete"] });
  await check("To Do: complete unknown", "complete_reminder", { id: "T999==", app: "microsoft_todo" }, { error: true, includes: ["not found"] });
  await check("To Do: completed hidden", "list_reminders", { app: "microsoft_todo", query: "all" }, { excludes: ["Call mom", "Buy rice"] });

  // ---- OneNote
  await check("OneNote: default section", "create_note", { title: "Trip <ideas> & plans", content: "# Pokhara\n- Phewa lake\n- [ ] book hotel\n**Sunrise** at Sarangkot", app: "onenote" }, { includes: ["Note saved in OneNote", "Location:", "Link: https://onedrive.live.com"] });
  await check("OneNote: named section", "create_note", { title: "Standup", content: "1. done\n2. todo", folder: "Work/Meetings", app: "onenote" }, { includes: ["Location: Work/Meetings"] });
  await check("OneNote: section only name", "create_note", { title: "Retro", content: "ok", folder: "meetings", app: "onenote" }, { includes: ["Work/Meetings"] });
  await check("OneNote: unknown section", "create_note", { title: "x", content: "y", folder: "Nope", app: "onenote" }, { error: true, includes: ["Available sections"] });
  await check("OneNote: search", "search_notes", { query: "trip", app: "onenote" }, { includes: ["Trip <ideas> & plans"] });
  await check("OneNote: search quote", "search_notes", { query: "o'neil", app: "onenote" }, { includes: ["No notes matching"] });

  // ---- Obsidian
  await check("Obsidian: default folder", "create_note", { title: "Trip ideas", content: "- Phewa lake\n- [ ] book hotel", app: "obsidian" }, { includes: ["Location: Inbox/Trip ideas.md", "obsidian://open?vault="] });
  await check("Obsidian: same title no overwrite", "create_note", { title: "Trip ideas", content: "second", app: "obsidian" }, { includes: ["Inbox/Trip ideas (2).md"] });
  await check("Obsidian: nested folder", "create_note", { title: "Standup 10/29", content: "notes", folder: "Work/Meetings", app: "obsidian" }, { includes: ["Work/Meetings/Standup 10 29.md"] });
  await check("Obsidian: path escape blocked", "create_note", { title: "../../etc/passwd", content: "x", folder: "../../..", app: "obsidian" }, { includes: ["Location: etc passwd.md"], excludes: ["../"] });
  await check("Obsidian: search", "search_notes", { query: "phewa", app: "obsidian" }, { includes: ["Trip ideas", "Phewa lake"] });

  // ---- existing apps still fine
  await check("Todoist still default", "create_reminder", { title: "Pay rent", due: "Nov 1 10am" }, { includes: ["Reminder created in Todoist"] });
  await check("Notion still default", "create_note", { title: "Hello", content: "world" }, { includes: ["Note saved in Notion"] });
  await check("Apple fallback lists new apps", "create_note", { title: "x", content: "y", app: "apple_notes" }, { error: true, includes: ["OneNote (onenote)", "Obsidian (obsidian)"] });
}

await client.close();
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
