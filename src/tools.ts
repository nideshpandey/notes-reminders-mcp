import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { APPLE_IDS, appleUnavailable, isApple } from "./providers/apple.js";
import type { ProviderRegistry } from "./providers/index.js";
import type { NotesProvider, ProviderBase, RemindersProvider } from "./providers/types.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const lines = (...xs: (string | undefined | false)[]) => xs.filter(Boolean).join("\n");

function nowIn(tz: string): string {
  const local = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  return `${local} (${tz})`;
}

async function run(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[tool error]", msg);
    return fail(msg);
  }
}

function appList(pool: ProviderBase[], def?: ProviderBase): string {
  return pool.map((p) => `${p.name} (${p.id})${p === def ? " [default]" : ""}`).join(", ");
}

export function registerTools(server: McpServer, cfg: AppConfig, registry: ProviderRegistry): void {
  // Re-evaluated per request, so newly signed-in apps appear without a restart.
  const providers = registry.available();
  const { reminders, notes, unconfigured } = providers;

  const reminderIds: [string, ...string[]] = ["apple_reminders", ...reminders.map((p) => p.id)];
  const noteIds: [string, ...string[]] = ["apple_notes", ...notes.map((p) => p.id)];

  const defaultReminders = reminders.find((p) => p.id === cfg.defaults.reminders) ?? reminders[0];
  const defaultNotes = notes.find((p) => p.id === cfg.defaults.notes) ?? notes[0];

  /** Pick the provider for a call, applying the Apple fallback rules. */
  function pick<P extends RemindersProvider | NotesProvider>(
    requested: string | undefined,
    pool: P[],
    def: P | undefined,
    fallbackId?: string,
  ): { provider: P; note?: string } {
    if (requested && isApple(requested)) {
      const fallback = fallbackId ? pool.find((p) => p.id === fallbackId) : undefined;
      if (cfg.appleFallback.mode === "default" && fallback) {
        const label = requested === "apple_notes" ? "Apple Notes" : "Apple Reminders";
        return {
          provider: fallback,
          note: `${label} only works from Claude Desktop on the Mac, so this was saved to ${fallback.name} instead. Tell the user.`,
        };
      }
      throw appleUnavailable(requested, cfg, pool);
    }
    if (requested) {
      const p = pool.find((x) => x.id === requested);
      if (p) return { provider: p };
      const known = unconfigured.find((x) => x.id === requested);
      if (known) throw new Error(`${known.name} is not set up on this server yet (to enable: ${known.setupHint}). Ask the user to pick one of: ${appList(pool)}`);
      throw new Error(`Unknown app "${requested}". Available: ${appList(pool) || "none"}`);
    }
    if (!def) throw new Error("No app is set up for this on the server. See the README to connect one.");
    return { provider: def };
  }

  // ---------------------------------------------------------------- reminders
  if (reminders.length) {
    server.registerTool(
      "create_reminder",
      {
        title: "Create reminder / task",
        description:
          "Save a reminder or to-do in the user's task app. Use this whenever the user asks to be reminded of " +
          "something, says 'remind me', 'don't let me forget', 'add to my to-do list', or mentions a task with a " +
          "deadline. Do not just acknowledge the request in chat — call this tool so it is actually saved. " +
          `Current time for the user: ${nowIn(cfg.timezone)}. ` +
          `Apps: ${appList(reminders, defaultReminders)}. Only pass 'app' if the user names a specific app. ` +
          "After saving, repeat the due date/time from the result so the user can confirm it.",
        inputSchema: {
          title: z.string().min(1).describe("Short reminder text, e.g. 'Call mom'"),
          due: z
            .string()
            .optional()
            .describe(
              "When it is due. Prefer natural language exactly as the user said it ('tomorrow at 6pm', 'every Monday 9am', 'Nov 1'), " +
                "or an ISO 8601 date-time WITH offset (2026-11-01T10:00:00+05:45). Omit if no time was given.",
            ),
          notes: z.string().optional().describe("Extra details for the reminder"),
          list: z.string().optional().describe("Project/list name in the app, only if the user mentions one"),
          priority: z
            .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
            .optional()
            .describe("1 = normal (default), 4 = urgent"),
          app: z.enum(reminderIds).optional().describe("Target app id. Omit to use the default."),
        },
        annotations: { destructiveHint: false, openWorldHint: true },
      },
      async (args) =>
        run(async () => {
          const { provider, note } = pick(args.app, reminders, defaultReminders, cfg.appleFallback.reminders);
          const item = await provider.createReminder(args);
          return ok(
            lines(
              `Reminder created in ${provider.name}.`,
              `Title: ${item.title}`,
              item.due ? `Due: ${item.due}` : "Due: (none)",
              item.list && `List: ${item.list}`,
              item.url && `Link: ${item.url}`,
              `ID: ${item.id}`,
              item.warning && `Note: ${item.warning}`,
              note,
            ),
          );
        }),
    );

    server.registerTool(
      "list_reminders",
      {
        title: "List reminders / tasks",
        description:
          "List the user's upcoming or matching reminders. Without a query, returns overdue items and the next 7 days. Query syntax per app: " +
          reminders.map((p) => `${p.name}: ${p.queryHint}`).join("; ") +
          ".",
        inputSchema: {
          query: z.string().optional(),
          limit: z.number().int().min(1).max(100).default(20),
          app: z.enum(reminderIds).optional(),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async (args) =>
        run(async () => {
          const { provider } = pick(args.app, reminders, defaultReminders);
          const items = await provider.listReminders({ query: args.query, limit: args.limit ?? 20 });
          if (!items.length) return ok(`No matching reminders in ${provider.name}.`);
          return ok(
            `${provider.name} reminders:\n` +
              items.map((i) => `- ${i.title}${i.due ? ` — due ${i.due}` : ""}${i.list ? ` [${i.list}]` : ""} (id: ${i.id})`).join("\n"),
          );
        }),
    );

    server.registerTool(
      "complete_reminder",
      {
        title: "Complete reminder / task",
        description: "Mark a reminder as done. Get the id from list_reminders or create_reminder first, and pass the same app.",
        inputSchema: {
          id: z.string().min(1),
          app: z.enum(reminderIds).optional(),
        },
        annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async (args) =>
        run(async () => {
          const { provider } = pick(args.app, reminders, defaultReminders);
          await provider.completeReminder(args.id);
          return ok(`Marked as complete in ${provider.name}.`);
        }),
    );
  }

  // -------------------------------------------------------------------- notes
  if (notes.length) {
    server.registerTool(
      "create_note",
      {
        title: "Create note",
        description:
          "Save a note in the user's notes app. Use this whenever the user says 'note this', 'save this', " +
          "'write this down', 'add to my notes', or asks to keep information for later. Do not just acknowledge " +
          "in chat — call this tool so it is actually saved. Content may use simple Markdown (headings, '- ' bullets, '- [ ]' checkboxes, **bold**). " +
          `Apps: ${appList(notes, defaultNotes)}. Only pass 'app' if the user names a specific app.`,
        inputSchema: {
          title: z.string().min(1).describe("Short descriptive title"),
          content: z.string().describe("The note body. Keep the user's wording; do not summarise unless asked."),
          folder: z
            .string()
            .optional()
            .describe("Only if the user names one: parent page (Notion), folder path like 'Work/Meetings' (Obsidian), or section 'Notebook/Section' (OneNote)"),
          app: z.enum(noteIds).optional().describe("Target app id. Omit to use the default."),
        },
        annotations: { destructiveHint: false, openWorldHint: true },
      },
      async (args) =>
        run(async () => {
          const { provider, note } = pick(args.app, notes, defaultNotes, cfg.appleFallback.notes);
          const item = await provider.createNote(args);
          return ok(
            lines(
              `Note saved in ${provider.name}.`,
              `Title: ${item.title}`,
              item.location && `Location: ${item.location}`,
              item.url && `Link: ${item.url}`,
              note,
            ),
          );
        }),
    );

    server.registerTool(
      "search_notes",
      {
        title: "Search notes",
        description: "Find the user's existing notes by keyword (OneNote searches titles only).",
        inputSchema: {
          query: z.string().min(1),
          limit: z.number().int().min(1).max(50).default(10),
          app: z.enum(noteIds).optional(),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async (args) =>
        run(async () => {
          const { provider } = pick(args.app, notes, defaultNotes);
          const items = await provider.searchNotes({ query: args.query, limit: args.limit ?? 10 });
          if (!items.length) return ok(`No notes matching "${args.query}" in ${provider.name}.`);
          return ok(
            `${provider.name} notes:\n` +
              items
                .map(
                  (i) =>
                    `- ${i.title}${i.location && i.location !== i.title ? ` (${i.location})` : ""}${i.url ? ` — ${i.url}` : ""}` +
                    (i.snippet ? `\n  ${i.snippet}` : ""),
                )
                .join("\n"),
          );
        }),
    );
  }

  // --------------------------------------------------------------------- meta
  server.registerTool(
    "list_apps",
    {
      title: "List connected apps",
      description: "Show which notes and reminder apps are connected, the defaults, their lists/folders, and apps not yet set up.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      run(async () => {
        const out = [`Current time: ${nowIn(cfg.timezone)}`, "", "Reminder apps:"];
        if (!reminders.length) out.push("- none set up");
        for (const p of reminders) {
          let lists: string;
          try {
            lists = (await p.listLists()).join(", ") || "(none)";
          } catch (e) {
            lists = `(could not load: ${(e as Error).message})`;
          }
          out.push(`- ${p.name} (${p.id})${p === defaultReminders ? " [default]" : ""} — lists: ${lists}`);
        }
        out.push("", "Notes apps:");
        if (!notes.length) out.push("- none set up");
        for (const p of notes) {
          let folders = "";
          if (p.listFolders) {
            try {
              const f = await p.listFolders();
              folders = ` — folders: ${f.slice(0, 30).join(", ") || "(none)"}${f.length > 30 ? ", …" : ""}`;
            } catch (e) {
              folders = ` — (could not load folders: ${(e as Error).message})`;
            }
          }
          out.push(`- ${p.name} (${p.id})${p === defaultNotes ? " [default]" : ""}${folders}`);
        }
        out.push("", `Apple Notes / Apple Reminders (${APPLE_IDS.join(", ")}): only available in Claude Desktop on the Mac.`);
        if (unconfigured.length) {
          out.push("", "Not set up on this server (the server owner can enable them):");
          for (const p of unconfigured) out.push(`- ${p.name}: ${p.setupHint}`);
        }
        return ok(out.join("\n"));
      }),
  );
}
