import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import type { AppConfig } from "../config.js";
import { localParts, offsetString, tzOffsetMinutes } from "../util/dates.js";
import type { CreateNoteInput, NoteItem, NotesProvider } from "./types.js";

const MAX_FILES = 10_000;
const MAX_FILE_BYTES = 1_000_000;

/** Make a string safe as a single file or folder name on every OS. */
export function safeName(name: string, fallback = "Untitled"): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#^[\]]/g, " ") // illegal on Windows/macOS or special in Obsidian links
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "") // no hidden files
    .replace(/[.\s]+$/, "") // Windows dislikes trailing dots/spaces
    .slice(0, 100)
    .trim();
  return cleaned || fallback;
}

export class ObsidianProvider implements NotesProvider {
  id = "obsidian";
  name = "Obsidian";
  kind = "notes" as const;
  setupHint = "set obsidian.vaultPath in config.json to your synced vault folder";

  constructor(private cfg: AppConfig) {}

  private get vault(): string | undefined {
    const p = this.cfg.obsidian?.vaultPath?.trim();
    return p ? resolve(p) : undefined;
  }

  isConfigured(): boolean {
    const v = this.vault;
    try {
      return Boolean(v && existsSync(v) && statSync(v).isDirectory());
    } catch {
      return false;
    }
  }

  private vaultName(): string {
    return this.cfg.obsidian?.vaultName || basename(this.vault ?? "vault");
  }

  /** Resolve a folder inside the vault, refusing anything that escapes it. */
  private folderPath(folder?: string): { abs: string; rel: string } {
    const vault = this.vault!;
    const raw = (folder ?? this.cfg.obsidian?.defaultFolder ?? "").trim();
    const parts = raw
      .split(/[\\/]+/)
      .map((s) => s.trim())
      .filter((s) => s && s !== "." && s !== "..")
      .map((s) => safeName(s, "Folder"));
    const abs = resolve(vault, ...parts);
    if (abs !== vault && !abs.startsWith(vault + sep)) throw new Error("Folder must be inside the vault.");
    return { abs, rel: parts.join("/") };
  }

  private obsidianUrl(relPath: string): string {
    const file = relPath.replace(/\.md$/, "");
    return `obsidian://open?vault=${encodeURIComponent(this.vaultName())}&file=${encodeURIComponent(file)}`;
  }

  async createNote(input: CreateNoteInput): Promise<NoteItem> {
    const { abs: dir, rel: relDir } = this.folderPath(input.folder);
    await mkdir(dir, { recursive: true });

    const now = new Date();
    const tz = this.cfg.timezone;
    const lp = localParts(now, tz);
    const created = `${lp.date}T${lp.time}${offsetString(tzOffsetMinutes(tz, now))}`;

    const body = input.content.replace(/\r\n/g, "\n").trimEnd() + "\n";
    const text =
      this.cfg.obsidian?.frontmatter === false ? body : `---\ncreated: ${created}\nsource: notes-reminders-mcp\n---\n\n${body}`;

    const base = safeName(input.title);
    for (let n = 1; n < 1000; n++) {
      const fileName = n === 1 ? `${base}.md` : `${base} (${n}).md`;
      try {
        // "wx" = fail if the file exists, so existing notes are never overwritten.
        await writeFile(join(dir, fileName), text, { flag: "wx", encoding: "utf8" });
        const rel = relDir ? `${relDir}/${fileName}` : fileName;
        return { id: rel, title: fileName.replace(/\.md$/, ""), location: rel, url: this.obsidianUrl(rel) };
      } catch (err: any) {
        if (err?.code !== "EEXIST") throw err;
      }
    }
    throw new Error("Too many notes with the same title.");
  }

  async searchNotes({ query, limit }: { query: string; limit: number }): Promise<NoteItem[]> {
    const vault = this.vault!;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits: { item: NoteItem; score: number; mtime: number }[] = [];
    let seen = 0;

    const walk = async (dir: string): Promise<void> => {
      if (seen >= MAX_FILES) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue; // .obsidian, .trash, .git
        const full = join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) {
          if (++seen > MAX_FILES) return;
          const st = await stat(full).catch(() => undefined);
          if (!st || st.size > MAX_FILE_BYTES) continue;
          const title = e.name.replace(/\.md$/i, "");
          const content = await readFile(full, "utf8").catch(() => "");
          const lt = title.toLowerCase();
          const lc = content.toLowerCase();
          if (!terms.every((t) => lt.includes(t) || lc.includes(t))) continue;
          const score = terms.filter((t) => lt.includes(t)).length * 10 + terms.length;
          const rel = relative(vault, full).split(sep).join("/");
          hits.push({ item: { id: rel, title, location: rel, url: this.obsidianUrl(rel), snippet: snippet(content, terms) }, score, mtime: st.mtimeMs });
        }
      }
    };

    await walk(vault);
    hits.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
    return hits.slice(0, limit).map((h) => h.item);
  }

  async listFolders(): Promise<string[]> {
    const vault = this.vault!;
    const out: string[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 2 || out.length > 100) return;
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        const full = join(dir, e.name);
        out.push(relative(vault, full).split(sep).join("/"));
        await walk(full, depth + 1);
      }
    };
    await walk(vault, 0);
    return out;
  }
}

function snippet(content: string, terms: string[]): string | undefined {
  const body = content.replace(/^---\n[\s\S]*?\n---\n/, "");
  const lower = body.toLowerCase();
  const idx = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  if (!Number.isFinite(idx)) return body.slice(0, 120).replace(/\s+/g, " ").trim() || undefined;
  const start = Math.max(0, idx - 50);
  return (start > 0 ? "…" : "") + body.slice(start, idx + 90).replace(/\s+/g, " ").trim() + "…";
}
