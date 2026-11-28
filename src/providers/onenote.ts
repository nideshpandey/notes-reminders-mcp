import type { AppConfig } from "../config.js";
import { secrets } from "../config.js";
import { isMicrosoftSignedIn } from "../auth/microsoft.js";
import { localParts, offsetString, tzOffsetMinutes } from "../util/dates.js";
import { escapeHtml, markdownToHtml } from "../util/markdown.js";
import { graph, graphAll } from "./graph.js";
import type { CreateNoteInput, NoteItem, NotesProvider } from "./types.js";

interface Section {
  id: string;
  displayName?: string;
  name?: string;
  parentNotebook?: { displayName?: string; name?: string };
}

interface Page {
  id: string;
  title?: string;
  links?: { oneNoteWebUrl?: { href?: string }; oneNoteClientUrl?: { href?: string } };
  parentSection?: { displayName?: string; name?: string };
}

const nameOf = (x?: { displayName?: string; name?: string }) => x?.displayName ?? x?.name ?? "";

export class OneNoteProvider implements NotesProvider {
  id = "onenote";
  name = "OneNote";
  kind = "notes" as const;
  private sectionCache?: { at: number; sections: Section[] };

  constructor(private cfg: AppConfig) {}

  get setupHint(): string {
    return secrets.msClientId
      ? "run on the server: npm run login microsoft"
      : "set MS_CLIENT_ID in .env, then run on the server: npm run login microsoft";
  }

  isConfigured(): boolean {
    return isMicrosoftSignedIn();
  }

  private async sections(): Promise<Section[]> {
    if (this.sectionCache && Date.now() - this.sectionCache.at < 5 * 60_000) return this.sectionCache.sections;
    const sections = await graphAll<Section>(
      this.cfg,
      "/me/onenote/sections?$expand=parentNotebook",
    );
    this.sectionCache = { at: Date.now(), sections };
    return sections;
  }

  private label(s: Section): string {
    const nb = nameOf(s.parentNotebook);
    return nb ? `${nb}/${nameOf(s)}` : nameOf(s);
  }

  /** Accepts "Section" or "Notebook/Section" (case-insensitive). */
  private async findSection(name: string): Promise<Section> {
    const all = await this.sections();
    const wanted = name.trim().toLowerCase();
    const match =
      all.find((s) => this.label(s).toLowerCase() === wanted) ?? all.find((s) => nameOf(s).toLowerCase() === wanted);
    if (!match) {
      throw new Error(`OneNote section "${name}" not found. Available sections: ${all.map((s) => this.label(s)).join(", ") || "none"}`);
    }
    return match;
  }

  async createNote(input: CreateNoteInput): Promise<NoteItem> {
    const now = new Date();
    const tz = this.cfg.timezone;
    const lp = localParts(now, tz);
    const created = `${lp.date}T${lp.time}${offsetString(tzOffsetMinutes(tz, now))}`;
    const html =
      `<!DOCTYPE html><html><head><title>${escapeHtml(input.title)}</title>` +
      `<meta name="created" content="${created}" /></head><body>` +
      markdownToHtml(input.content, { todoAttr: "data-tag" }) +
      `</body></html>`;

    const target = input.folder?.trim() || this.cfg.onenote?.defaultSection?.trim();
    let page: Page;
    let location: string;
    if (target) {
      const section = await this.findSection(target);
      page = await graph<Page>(this.cfg, { method: "POST", path: `/me/onenote/sections/${encodeURIComponent(section.id)}/pages`, html });
      location = this.label(section);
    } else {
      // No section configured: OneNote puts it in the default notebook's default section.
      page = await graph<Page>(this.cfg, { method: "POST", path: "/me/onenote/pages", html });
      location = "default notebook";
    }
    return { id: page.id, title: page.title ?? input.title, url: page.links?.oneNoteWebUrl?.href, location };
  }

  async searchNotes({ query, limit }: { query: string; limit: number }): Promise<NoteItem[]> {
    const q = query.trim().toLowerCase().replace(/'/g, "''");
    const filter = encodeURIComponent(`contains(tolower(title),'${q}')`);
    const res = await graph<{ value: Page[] }>(this.cfg, {
      // Default order is most recently modified first; parentSection is included by default.
      path: `/me/onenote/pages?$filter=${filter}&$top=${Math.min(limit, 100)}`,
    });
    return (res?.value ?? []).map((p) => ({
      id: p.id,
      title: p.title || "Untitled",
      url: p.links?.oneNoteWebUrl?.href,
      location: nameOf(p.parentSection) || undefined,
    }));
  }

  async listFolders(): Promise<string[]> {
    return (await this.sections()).map((s) => this.label(s));
  }
}
