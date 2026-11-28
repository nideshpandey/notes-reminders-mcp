import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Non-secret settings live in config.json.
 * Secrets (tokens, API keys) live in environment variables / .env.
 */
export interface AppConfig {
  /** Your IANA time zone, used to tell the model what "now" is. */
  timezone: string;
  defaults: {
    reminders: string; // provider id, e.g. "todoist"
    notes: string; // provider id, e.g. "notion"
  };
  /**
   * What to do when someone asks for Apple Notes / Apple Reminders on the Pi
   * (web or mobile Claude). "ask" = make the model ask the user which app to use.
   * "default" = silently use the fallback app below and tell the user.
   */
  appleFallback: {
    mode: "ask" | "default";
    reminders: string;
    notes: string;
  };
  server: {
    port: number;
    host: string;
  };
  todoist?: {
    /** Project used when no list is given. Omit for Todoist Inbox. */
    defaultProject?: string;
  };
  notion?: {
    /** ID of the Notion page that new notes are created under. */
    parentPageId?: string;
  };
  obsidian?: {
    /** Absolute path of the vault folder on this server. */
    vaultPath?: string;
    /** Folder inside the vault for new notes, e.g. "Inbox". Empty = vault root. */
    defaultFolder?: string;
    /** Vault name as shown in Obsidian (for obsidian:// links). Defaults to the folder name. */
    vaultName?: string;
    /** Add created/source properties at the top of each note. Default true. */
    frontmatter?: boolean;
  };
  microsoft?: {
    /** "common" (personal + work/school), "consumers" (personal only) or your tenant ID. */
    tenant?: string;
  };
  microsoftTodo?: {
    /** List used when none is given. Empty = your default "Tasks" list. */
    defaultList?: string;
  };
  onenote?: {
    /** "Notebook/Section" or "Section" for new notes. Empty = your default notebook's Quick Notes. */
    defaultSection?: string;
  };
}

const DEFAULTS: AppConfig = {
  timezone: "UTC",
  defaults: { reminders: "todoist", notes: "notion" },
  appleFallback: { mode: "ask", reminders: "todoist", notes: "notion" },
  server: { port: 8787, host: "127.0.0.1" },
};

/** Minimal .env loader so we need no extra dependency. Existing env vars win. */
function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

export function loadConfig(): AppConfig {
  const root = process.env.NRMCP_HOME ?? process.cwd();
  loadDotEnv(resolve(root, ".env"));

  const file = process.env.NRMCP_CONFIG ?? resolve(root, "config.json");
  let user: Partial<AppConfig> = {};
  if (existsSync(file)) {
    user = JSON.parse(readFileSync(file, "utf8"));
  } else {
    console.warn(`[config] ${file} not found, using defaults`);
  }

  const cfg: AppConfig = {
    ...DEFAULTS,
    ...user,
    defaults: { ...DEFAULTS.defaults, ...user.defaults },
    appleFallback: { ...DEFAULTS.appleFallback, ...user.appleFallback },
    server: { ...DEFAULTS.server, ...user.server },
  };
  if (process.env.PORT) cfg.server.port = Number(process.env.PORT);
  if (process.env.HOST) cfg.server.host = process.env.HOST;
  return cfg;
}

export const secrets = {
  get mcpSecret(): string | undefined {
    return process.env.MCP_SECRET;
  },
  get todoistToken(): string | undefined {
    return process.env.TODOIST_API_TOKEN;
  },
  get notionToken(): string | undefined {
    return process.env.NOTION_TOKEN;
  },
  /** Application (client) ID of your Azure app registration. Not a secret, but kept with the others. */
  get msClientId(): string | undefined {
    return process.env.MS_CLIENT_ID;
  },
  /** Only used by tests to point adapters at a mock server. */
  get todoistBaseUrl(): string | undefined {
    return process.env.TODOIST_BASE_URL;
  },
  get notionBaseUrl(): string | undefined {
    return process.env.NOTION_BASE_URL;
  },
};
