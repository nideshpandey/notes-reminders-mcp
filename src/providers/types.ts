/**
 * Shared shapes for every app adapter ("provider").
 * Adding a new app = implement NotesProvider and/or RemindersProvider
 * and register it in providers/index.ts.
 */

export interface CreateReminderInput {
  title: string;
  /** Free text ("tomorrow 6pm", "every monday 9am") or ISO 8601 with offset. */
  due?: string;
  notes?: string;
  /** Project / list name in the target app. */
  list?: string;
  /** 1 = normal … 4 = urgent */
  priority?: 1 | 2 | 3 | 4;
}

export interface ReminderItem {
  id: string;
  title: string;
  due?: string;
  list?: string;
  url?: string;
  /** Anything the user should know, e.g. a feature the app could not store. */
  warning?: string;
}

export interface CreateNoteInput {
  title: string;
  content: string;
  /** Folder / parent page / section name in the target app. */
  folder?: string;
}

export interface NoteItem {
  id: string;
  title: string;
  url?: string;
  /** Where it was saved, e.g. "Inbox/Trip ideas.md" or "Work/Meetings". */
  location?: string;
  snippet?: string;
}

export interface ProviderBase {
  /** Stable id used in tool calls, e.g. "todoist". */
  id: string;
  /** Human name, e.g. "Todoist". */
  name: string;
  /** False when credentials are missing; the provider is then hidden from tools. Checked on every request. */
  isConfigured(): boolean;
  /** One line telling the server owner how to enable this app. */
  setupHint: string;
}

export interface RemindersProvider extends ProviderBase {
  kind: "reminders";
  createReminder(input: CreateReminderInput): Promise<ReminderItem>;
  listReminders(opts: { query?: string; limit: number }): Promise<ReminderItem[]>;
  completeReminder(id: string): Promise<void>;
  listLists(): Promise<string[]>;
  /** Short hint for the model about the query syntax this app accepts. */
  queryHint: string;
}

export interface NotesProvider extends ProviderBase {
  kind: "notes";
  createNote(input: CreateNoteInput): Promise<NoteItem>;
  searchNotes(opts: { query: string; limit: number }): Promise<NoteItem[]>;
  /** Folders / sections / pages notes can be saved into, if the app has them. */
  listFolders?(): Promise<string[]>;
}

/** Thrown when an app cannot run in this environment (e.g. Apple apps on the Pi). */
export class UnavailableHereError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnavailableHereError";
  }
}
