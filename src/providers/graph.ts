import type { AppConfig } from "../config.js";
import { getMicrosoftToken } from "../auth/microsoft.js";

/** Small Microsoft Graph client shared by To Do and OneNote. */

export function graphBase(): string {
  return process.env.MS_GRAPH_BASE_URL ?? "https://graph.microsoft.com/v1.0";
}

export interface GraphRequest {
  method?: string;
  /** Path like "/me/todo/lists" or a full URL (for @odata.nextLink). */
  path: string;
  json?: unknown;
  html?: string;
}

export async function graph<T = any>(cfg: AppConfig, req: GraphRequest): Promise<T> {
  const url = req.path.startsWith("http") ? req.path : `${graphBase()}${req.path}`;

  const send = async (token: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let body: string | undefined;
    if (req.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(req.json);
    } else if (req.html !== undefined) {
      headers["Content-Type"] = "text/html";
      body = req.html;
    }
    return fetch(url, { method: req.method ?? "GET", headers, body });
  };

  let res = await send(await getMicrosoftToken(cfg));
  if (res.status === 401) res = await send(await getMicrosoftToken(cfg, true));
  if (res.status === 429 || res.status === 503) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 2, 10) * 1000;
    await new Promise((r) => setTimeout(r, wait));
    res = await send(await getMicrosoftToken(cfg));
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.error?.code ?? (typeof data === "string" ? data.slice(0, 200) : res.statusText);
    throw new Error(`Microsoft Graph error ${res.status}: ${msg}`);
  }
  return data as T;
}

/** Follow @odata.nextLink pages up to `maxPages`. */
export async function graphAll<T = any>(cfg: AppConfig, path: string, maxPages = 5): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  for (let i = 0; next && i < maxPages; i++) {
    const page: any = await graph(cfg, { path: next });
    out.push(...(page?.value ?? []));
    next = page?.["@odata.nextLink"];
  }
  return out;
}
