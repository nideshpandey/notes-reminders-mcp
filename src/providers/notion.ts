import { Client } from "@notionhq/client";
import type { AppConfig } from "../config.js";
import { secrets } from "../config.js";
import type { CreateNoteInput, NoteItem, NotesProvider } from "./types.js";

// Notion limits: 2000 chars per rich_text item, 100 blocks per request.
const MAX_TEXT = 2000;
const MAX_BLOCKS = 100;

type Block = Record<string, unknown>;

function richText(text: string) {
  const parts: { type: "text"; text: { content: string } }[] = [];
  for (let i = 0; i < text.length; i += MAX_TEXT) {
    parts.push({ type: "text", text: { content: text.slice(i, i + MAX_TEXT) } });
  }
  return parts.length ? parts : [{ type: "text" as const, text: { content: "" } }];
}

/** Turn simple Markdown-ish text into Notion blocks. */
export function textToBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of content.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      const type = `heading_${m[1].length}`;
      blocks.push({ object: "block", type, [type]: { rich_text: richText(m[2]) } });
    } else if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/))) {
      blocks.push({ object: "block", type: "to_do", to_do: { rich_text: richText(m[2]), checked: m[1].toLowerCase() === "x" } });
    } else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      blocks.push({ object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: richText(m[1]) } });
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      blocks.push({ object: "block", type: "numbered_list_item", numbered_list_item: { rich_text: richText(m[1]) } });
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      blocks.push({ object: "block", type: "quote", quote: { rich_text: richText(m[1]) } });
    } else {
      blocks.push({ object: "block", type: "paragraph", paragraph: { rich_text: richText(line) } });
    }
  }
  return blocks;
}

function pageTitle(page: any): string {
  const props = page?.properties ?? {};
  for (const key of Object.keys(props)) {
    const p = props[key];
    if (p?.type === "title") return (p.title ?? []).map((t: any) => t.plain_text ?? t.text?.content ?? "").join("");
  }
  return "Untitled";
}

export class NotionProvider implements NotesProvider {
  id = "notion";
  name = "Notion";
  kind = "notes" as const;
  setupHint = "set NOTION_TOKEN in .env and notion.parentPageId in config.json";
  private notion?: Client;

  constructor(private cfg: AppConfig) {}

  isConfigured(): boolean {
    return Boolean(secrets.notionToken);
  }

  private client(): Client {
    if (!this.notion) {
      const auth = secrets.notionToken;
      if (!auth) throw new Error("NOTION_TOKEN is not set");
      this.notion = new Client({ auth, ...(secrets.notionBaseUrl ? { baseUrl: secrets.notionBaseUrl } : {}) });
    }
    return this.notion;
  }

  private async findPageByTitle(title: string): Promise<string | undefined> {
    const res: any = await this.client().search({
      query: title,
      filter: { property: "object", value: "page" },
      page_size: 20,
    } as any);
    const exact = res.results.find((p: any) => pageTitle(p).trim().toLowerCase() === title.trim().toLowerCase());
    return exact?.id;
  }

  private async resolveParent(folder?: string): Promise<string> {
    if (folder) {
      const id = await this.findPageByTitle(folder);
      if (id) return id;
      throw new Error(
        `No Notion page titled "${folder}" is shared with this integration. ` +
          `Share that page with the integration in Notion (••• → Connections), or omit the folder to use the default page.`,
      );
    }
    const def = this.cfg.notion?.parentPageId;
    if (!def) {
      throw new Error("No Notion parent page configured. Set notion.parentPageId in config.json.");
    }
    return def;
  }

  async createNote(input: CreateNoteInput): Promise<NoteItem> {
    const parentId = await this.resolveParent(input.folder);
    const blocks = textToBlocks(input.content);
    const first = blocks.slice(0, MAX_BLOCKS);

    const page: any = await this.client().pages.create({
      parent: { page_id: parentId },
      properties: { title: { title: richText(input.title) } },
      children: first,
    } as any);

    for (let i = MAX_BLOCKS; i < blocks.length; i += MAX_BLOCKS) {
      await this.client().blocks.children.append({
        block_id: page.id,
        children: blocks.slice(i, i + MAX_BLOCKS),
      } as any);
    }

    return { id: page.id, title: input.title, url: page.url };
  }

  async searchNotes({ query, limit }: { query: string; limit: number }): Promise<NoteItem[]> {
    const res: any = await this.client().search({
      query,
      filter: { property: "object", value: "page" },
      page_size: Math.min(limit, 100),
    } as any);
    return res.results.slice(0, limit).map((p: any) => ({ id: p.id, title: pageTitle(p), url: p.url }));
  }
}
