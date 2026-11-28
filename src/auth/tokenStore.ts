import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * Stores OAuth tokens for apps that need a sign-in (Microsoft, later Google/TickTick).
 * Kept in <NRMCP_HOME>/data/tokens.json, readable only by the server's user.
 * Never commit this file.
 */
export interface StoredToken {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  scope?: string;
  /** Who signed in, for display only. */
  account?: string;
}

export function dataDir(): string {
  return resolve(process.env.NRMCP_HOME ?? process.cwd(), "data");
}

function tokenFile(): string {
  return process.env.NRMCP_TOKENS ?? resolve(dataDir(), "tokens.json");
}

function readAll(): Record<string, StoredToken> {
  const file = tokenFile();
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`Token file ${file} is corrupted. Delete it and sign in again.`);
  }
}

export const tokenStore = {
  has(app: string): boolean {
    return Boolean(readAll()[app]);
  },
  get(app: string): StoredToken | undefined {
    return readAll()[app];
  },
  set(app: string, token: StoredToken): void {
    const file = tokenFile();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const all = readAll();
    all[app] = token;
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  },
  remove(app: string): void {
    const all = readAll();
    if (!all[app]) return;
    delete all[app];
    const file = tokenFile();
    writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
  },
};
