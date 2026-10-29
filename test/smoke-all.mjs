// End-to-end test across all apps, run against test/mock-apis.mjs.
// Usage: MCP_URL=http://127.0.0.1:8787/mcp/<secret> node test/smoke-all.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_URL ?? "http://127.0.0.1:8787/mcp";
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

const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));

await check("list_apps", "list_apps", {}, { includes: ["Todoist (todoist) [default] — lists: Inbox, Personal, Work", "Notion (notion) [default]"] });

// ---- Todoist
await check("Todoist: natural language due", "create_reminder", { title: "Call mom", due: "tomorrow at 6pm" }, { includes: ["Reminder created in Todoist", "List: Inbox"] });
await check("Todoist: ISO due + project + priority", "create_reminder", { title: "Pay rent", due: "2026-11-01T10:00:00+05:45", list: "personal", priority: 4 }, { includes: ["List: Personal"] });
await check("Todoist: unknown project", "create_reminder", { title: "x", list: "Nope" }, { error: true, includes: ["Available projects: Inbox, Personal, Work"] });
const listed = await check("Todoist: list", "list_reminders", {}, { includes: ["Call mom", "Pay rent"] });
const id = listed.match(/Call mom.*\(id: ([^)]+)\)/)[1];
await check("Todoist: complete", "complete_reminder", { id }, { includes: ["complete"] });
await check("Todoist: completed hidden", "list_reminders", {}, { excludes: ["Call mom"] });

// ---- Notion
await check("Notion: default page", "create_note", { title: "Trip ideas", content: "# Pokhara\n- Phewa lake\n- [ ] book hotel\nSunrise at Sarangkot" }, { includes: ["Note saved in Notion", "Link: https://www.notion.so/"] });
await check("Notion: named page", "create_note", { title: "Dal bhat", content: "lentils, rice", folder: "Recipes" }, { includes: ["Note saved in Notion"] });
await check("Notion: unknown page", "create_note", { title: "x", content: "y", folder: "Nope" }, { error: true, includes: ["Share that page"] });
await check("Notion: long note", "create_note", { title: "Long", content: Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n") }, { includes: ["Note saved"] });
await check("Notion: search", "search_notes", { query: "trip" }, { includes: ["Trip ideas"] });

// ---- Apple fallback
await check("Apple Reminders → ask", "create_reminder", { title: "x", app: "apple_reminders" }, { error: true, includes: ["Nothing was saved", "Todoist (todoist)"] });
await check("Apple Notes → ask", "create_note", { title: "x", content: "y", app: "apple_notes" }, { error: true, includes: ["Nothing was saved", "Notion (notion)"] });

await client.close();
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
