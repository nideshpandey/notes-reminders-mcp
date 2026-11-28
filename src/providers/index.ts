import type { AppConfig } from "../config.js";
import { MicrosoftTodoProvider } from "./microsoftTodo.js";
import { NotionProvider } from "./notion.js";
import { ObsidianProvider } from "./obsidian.js";
import { OneNoteProvider } from "./onenote.js";
import { TodoistProvider } from "./todoist.js";
import type { NotesProvider, RemindersProvider } from "./types.js";

/**
 * Every app adapter the server knows about. Each one switches itself on when its
 * keys/sign-in/folder are present; `available()` is checked on every request, so
 * signing in to a new app does not need a restart.
 *
 * To add an app: implement RemindersProvider or NotesProvider and add it here.
 */
export function buildProviders(cfg: AppConfig) {
  const allReminders: RemindersProvider[] = [new TodoistProvider(cfg), new MicrosoftTodoProvider(cfg)];
  const allNotes: NotesProvider[] = [new NotionProvider(cfg), new ObsidianProvider(cfg), new OneNoteProvider(cfg)];

  return {
    available() {
      return {
        reminders: allReminders.filter((p) => p.isConfigured()),
        notes: allNotes.filter((p) => p.isConfigured()),
        unconfigured: [...allReminders, ...allNotes].filter((p) => !p.isConfigured()),
      };
    },
  };
}

export type ProviderRegistry = ReturnType<typeof buildProviders>;
export type Providers = ReturnType<ProviderRegistry["available"]>;
