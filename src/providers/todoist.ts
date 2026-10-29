import { TodoistApi } from "@doist/todoist-sdk";
import type { AppConfig } from "../config.js";
import { secrets } from "../config.js";
import type { CreateReminderInput, ReminderItem, RemindersProvider } from "./types.js";

type Task = Awaited<ReturnType<TodoistApi["addTask"]>>;

/** ISO 8601 date-time with an explicit offset or Z, e.g. 2026-11-01T10:00:00+05:45 */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Plain date, e.g. 2026-11-01 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class TodoistProvider implements RemindersProvider {
  id = "todoist";
  name = "Todoist";
  kind = "reminders" as const;
  setupHint = "set TODOIST_API_TOKEN in .env";
  queryHint = "Todoist filter syntax, e.g. 'today', 'overdue', 'p1', '#Work', 'search: milk'";
  private api?: TodoistApi;
  private projectCache?: { at: number; byName: Map<string, string>; byId: Map<string, string> };

  constructor(private cfg: AppConfig) {}

  isConfigured(): boolean {
    return Boolean(secrets.todoistToken);
  }

  private client(): TodoistApi {
    if (!this.api) {
      const token = secrets.todoistToken;
      if (!token) throw new Error("TODOIST_API_TOKEN is not set");
      const base = secrets.todoistBaseUrl;
      this.api = base ? new TodoistApi(token, { baseUrl: base }) : new TodoistApi(token);
    }
    return this.api;
  }

  private async projects() {
    if (this.projectCache && Date.now() - this.projectCache.at < 5 * 60_000) return this.projectCache;
    const byName = new Map<string, string>();
    const byId = new Map<string, string>();
    let cursor: string | null = null;
    do {
      const page = await this.client().getProjects({ cursor, limit: 200 });
      for (const p of page.results) {
        byName.set(p.name.toLowerCase(), p.id);
        byId.set(p.id, p.name);
      }
      cursor = page.nextCursor;
    } while (cursor);
    this.projectCache = { at: Date.now(), byName, byId };
    return this.projectCache;
  }

  private async resolveProject(list?: string): Promise<string | undefined> {
    const name = list ?? this.cfg.todoist?.defaultProject;
    if (!name) return undefined; // Inbox
    const { byName, byId } = await this.projects();
    const id = byName.get(name.toLowerCase());
    if (!id) {
      const available = [...byId.values()].join(", ");
      throw new Error(`Todoist project "${name}" not found. Available projects: ${available}`);
    }
    return id;
  }

  /** Show due times in the user's own time zone, e.g. "Tue, Oct 27, 18:00". */
  private formatDue(due: NonNullable<Task["due"]>): string {
    let out = due.date;
    if (due.datetime) {
      const d = new Date(due.datetime);
      if (!Number.isNaN(d.getTime())) {
        out = new Intl.DateTimeFormat("en-US", {
          timeZone: this.cfg.timezone,
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(d);
      }
    }
    return due.isRecurring ? `${out} (repeats: ${due.string})` : out;
  }

  private toItem(t: Task, projectNames?: Map<string, string>): ReminderItem {
    return {
      id: t.id,
      title: t.content,
      due: t.due ? this.formatDue(t.due) : undefined,
      list: projectNames?.get(t.projectId),
      url: `https://app.todoist.com/app/task/${t.id}`,
    };
  }

  async createReminder(input: CreateReminderInput): Promise<ReminderItem> {
    const projectId = await this.resolveProject(input.list);
    const due = input.due?.trim();

    let dueArgs: { dueDatetime?: string; dueDate?: string; dueString?: string; dueLang?: string } = {};
    if (due) {
      if (ISO_WITH_OFFSET.test(due)) dueArgs = { dueDatetime: new Date(due).toISOString() };
      else if (ISO_DATE.test(due)) dueArgs = { dueDate: due };
      else dueArgs = { dueString: due, dueLang: "en" };
    }

    const task = await this.client().addTask({
      content: input.title,
      description: input.notes,
      projectId,
      priority: input.priority,
      ...dueArgs,
    } as Parameters<TodoistApi["addTask"]>[0]);

    const { byId } = await this.projects();
    return this.toItem(task, byId);
  }

  async listReminders({ query, limit }: { query?: string; limit: number }): Promise<ReminderItem[]> {
    const page = await this.client().getTasksByFilter({
      query: query?.trim() || "overdue | 7 days",
      limit: Math.min(limit, 200),
    });
    const { byId } = await this.projects();
    return page.results.slice(0, limit).map((t) => this.toItem(t, byId));
  }

  async completeReminder(id: string): Promise<void> {
    await this.client().closeTask(id);
  }

  async listLists(): Promise<string[]> {
    const { byId } = await this.projects();
    return [...byId.values()];
  }
}
