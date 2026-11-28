import type { AppConfig } from "../config.js";
import { secrets } from "../config.js";
import { isMicrosoftSignedIn } from "../auth/microsoft.js";
import { formatInTz, localParts, parseDue, type ParsedDue } from "../util/dates.js";
import { graph, graphAll } from "./graph.js";
import type { CreateReminderInput, ReminderItem, RemindersProvider } from "./types.js";

interface TodoList {
  id: string;
  displayName: string;
  wellknownListName?: string;
}

interface TodoTask {
  id: string;
  title: string;
  status: string;
  importance?: string;
  body?: { content?: string };
  dueDateTime?: { dateTime: string; timeZone: string };
  reminderDateTime?: { dateTime: string; timeZone: string };
  isReminderOn?: boolean;
  recurrence?: { pattern?: { type?: string; interval?: number; daysOfWeek?: string[] } };
}

/** Graph wants "2026-10-30T12:15:00.0000000" + a timeZone; we always send UTC. */
const graphUtc = (d: Date) => ({ dateTime: d.toISOString().replace("Z", ""), timeZone: "UTC" });

function graphToDate(v?: { dateTime: string; timeZone: string }): Date | undefined {
  if (!v?.dateTime) return undefined;
  const iso = /UTC|^Etc\/UTC$/i.test(v.timeZone) && !/[zZ]|[+-]\d\d:\d\d$/.test(v.dateTime) ? `${v.dateTime}Z` : v.dateTime;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

const SEP = "~"; // never appears in Graph ids (base64/base64url)

export class MicrosoftTodoProvider implements RemindersProvider {
  id = "microsoft_todo";
  name = "Microsoft To Do";
  kind = "reminders" as const;
  queryHint = "a keyword, a list name, 'today', 'all' (no query = overdue + next 7 days)";
  private listCache?: { at: number; lists: TodoList[] };

  constructor(private cfg: AppConfig) {}

  get setupHint(): string {
    return secrets.msClientId
      ? "run on the server: npm run login microsoft"
      : "set MS_CLIENT_ID in .env, then run on the server: npm run login microsoft";
  }

  isConfigured(): boolean {
    return isMicrosoftSignedIn();
  }

  private async lists(): Promise<TodoList[]> {
    if (this.listCache && Date.now() - this.listCache.at < 5 * 60_000) return this.listCache.lists;
    const lists = await graphAll<TodoList>(this.cfg, "/me/todo/lists");
    this.listCache = { at: Date.now(), lists };
    return lists;
  }

  private async resolveList(name?: string): Promise<TodoList> {
    const lists = await this.lists();
    const wanted = name ?? this.cfg.microsoftTodo?.defaultList;
    if (wanted) {
      const l = lists.find((x) => x.displayName.toLowerCase() === wanted.toLowerCase());
      if (!l) throw new Error(`Microsoft To Do list "${wanted}" not found. Available lists: ${lists.map((x) => x.displayName).join(", ")}`);
      return l;
    }
    const def = lists.find((x) => x.wellknownListName === "defaultList") ?? lists[0];
    if (!def) throw new Error("No Microsoft To Do lists found on this account.");
    return def;
  }

  private recurrence(due: ParsedDue) {
    const r = due.recurrence!;
    const start = localParts(due.instant, this.cfg.timezone);
    const [y, mo, d] = start.date.split("-").map(Number);
    const pattern: Record<string, unknown> = { interval: r.interval, firstDayOfWeek: "sunday" };
    if (r.frequency === "daily") pattern.type = "daily";
    else if (r.frequency === "weekly") Object.assign(pattern, { type: "weekly", daysOfWeek: r.daysOfWeek?.length ? r.daysOfWeek : [start.weekday] });
    else if (r.frequency === "monthly") Object.assign(pattern, { type: "absoluteMonthly", dayOfMonth: d });
    else Object.assign(pattern, { type: "absoluteYearly", dayOfMonth: d, month: mo });
    void y;
    return { pattern, range: { type: "noEnd", startDate: due.localDate } };
  }

  private describeDue(t: TodoTask): string | undefined {
    const tz = this.cfg.timezone;
    const reminder = t.isReminderOn ? graphToDate(t.reminderDateTime) : undefined;
    let out: string | undefined;
    if (reminder) out = formatInTz(reminder, tz);
    else if (t.dueDateTime?.dateTime) {
      const [y, m, d] = t.dueDateTime.dateTime.slice(0, 10).split("-").map(Number);
      out = formatInTz(new Date(Date.UTC(y, m - 1, d, 12)), "UTC", false);
    }
    const p = t.recurrence?.pattern;
    if (out && p?.type) out += ` (repeats ${p.type}${p.daysOfWeek?.length ? " on " + p.daysOfWeek.join(", ") : ""})`;
    return out;
  }

  private toItem(t: TodoTask, list: TodoList): ReminderItem {
    return { id: `${list.id}${SEP}${t.id}`, title: t.title, due: this.describeDue(t), list: list.displayName };
  }

  async createReminder(input: CreateReminderInput): Promise<ReminderItem> {
    const list = await this.resolveList(input.list);
    const body: Record<string, unknown> = {
      title: input.title,
      importance: (input.priority ?? 1) >= 3 ? "high" : "normal",
    };
    if (input.notes) body.body = { content: input.notes, contentType: "text" };

    if (input.due?.trim()) {
      const due = parseDue(input.due, this.cfg.timezone);
      // To Do stores the due *date*; the alert time lives in reminderDateTime.
      body.dueDateTime = { dateTime: `${due.localDate}T00:00:00.0000000`, timeZone: "UTC" };
      if (due.hasTime) {
        body.reminderDateTime = graphUtc(due.instant);
        body.isReminderOn = true;
      }
      if (due.recurrence) body.recurrence = this.recurrence(due);
    }

    const task = await graph<TodoTask>(this.cfg, {
      method: "POST",
      path: `/me/todo/lists/${encodeURIComponent(list.id)}/tasks`,
      json: body,
    });
    const item = this.toItem(task, list);
    if (input.due?.trim() && !body.reminderDateTime) {
      item.warning = "No time was given, so it has a due date but no alert.";
    }
    return item;
  }

  async listReminders({ query, limit }: { query?: string; limit: number }): Promise<ReminderItem[]> {
    const lists = await this.lists();
    const q = query?.trim().toLowerCase() ?? "";
    const byList = lists.find((l) => l.displayName.toLowerCase() === q);
    const targets = byList ? [byList] : lists;

    const filter = encodeURIComponent("status ne 'completed'");
    const rows: { t: TodoTask; list: TodoList; when?: number }[] = [];
    for (const list of targets) {
      const tasks = await graphAll<TodoTask>(this.cfg, `/me/todo/lists/${encodeURIComponent(list.id)}/tasks?$filter=${filter}&$top=100`, 3);
      for (const t of tasks) {
        if (t.status === "completed") continue;
        const reminder = t.isReminderOn ? graphToDate(t.reminderDateTime) : undefined;
        const dueDate = t.dueDateTime?.dateTime ? new Date(`${t.dueDateTime.dateTime.slice(0, 10)}T23:59:59Z`) : undefined;
        rows.push({ t, list, when: (reminder ?? dueDate)?.getTime() });
      }
    }

    const now = Date.now();
    const endOfToday = new Date(`${localParts(new Date(), this.cfg.timezone).date}T23:59:59Z`).getTime();
    let picked = rows;
    if (byList || q === "all") picked = rows;
    else if (!q) picked = rows.filter((r) => r.when !== undefined && r.when <= now + 7 * 86_400_000);
    else if (q === "today") picked = rows.filter((r) => r.when !== undefined && r.when <= endOfToday);
    else {
      const terms = q.split(/\s+/);
      picked = rows.filter((r) => {
        const hay = `${r.t.title} ${r.t.body?.content ?? ""}`.toLowerCase();
        return terms.every((term) => hay.includes(term));
      });
    }

    picked.sort((a, b) => (a.when ?? Infinity) - (b.when ?? Infinity));
    return picked.slice(0, limit).map((r) => this.toItem(r.t, r.list));
  }

  async completeReminder(id: string): Promise<void> {
    let listId: string | undefined;
    let taskId = id;
    if (id.includes(SEP)) [listId, taskId] = id.split(SEP);

    const candidates = listId ? [listId] : (await this.lists()).map((l) => l.id);
    for (const lid of candidates) {
      try {
        await graph(this.cfg, {
          method: "PATCH",
          path: `/me/todo/lists/${encodeURIComponent(lid)}/tasks/${encodeURIComponent(taskId)}`,
          json: { status: "completed" },
        });
        return;
      } catch (err) {
        if (listId || !String((err as Error).message).includes(" 404")) throw err;
      }
    }
    throw new Error(`Task ${id} was not found in Microsoft To Do. Use list_reminders to get the current id.`);
  }

  async listLists(): Promise<string[]> {
    return (await this.lists()).map((l) => l.displayName);
  }
}
