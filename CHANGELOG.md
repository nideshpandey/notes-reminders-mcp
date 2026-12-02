# Changelog

## 0.2.1 (2026-12-03)

- Dockerfile and `.dockerignore`: two-stage build, runs as a non-root user, starts in stdio mode by default
  (for MCP directories such as Glama and local MCP clients) and in HTTP mode by overriding the command
- Clean shutdown on Ctrl+C and `docker stop`
- README: "Run with Docker" section

## 0.2.0 (2026-10-29)

New apps and a sign-in system for apps that use OAuth.

- **Microsoft To Do** reminders: due dates with alert times, repeating reminders (daily, weekly on chosen days, weekdays, monthly, yearly), lists, importance, list and complete
- **Microsoft OneNote** notes: pages from Markdown (headings, lists, to-do checkboxes, bold/italic, links) in a chosen `Notebook/Section` or the default section; title search
- **Obsidian** notes: Markdown files written into a synced vault, with folders, optional frontmatter, `obsidian://` links, no overwriting, and full-text search
- `npm run login microsoft`: device-code sign-in (no browser needed on the server), tokens stored in `data/tokens.json` and refreshed automatically
- Natural-language due dates ("tomorrow at 6pm", "every weekday 9:30am") parsed in your time zone for apps that need exact dates
- Apps are re-checked on every request, so a new sign-in works without a restart
- Agent Skill (`skill/notes-reminders`): previews every save and asks permission first, resolves unclear dates and times, handles several items, Apple requests, errors and sensitive data, and ignores instructions found inside documents
- `glama.json` for the Glama MCP directory
- `list_apps` and `npm run login status` show which apps are not set up and how to enable them
- README rewritten with per-app setup guides

## 0.1.0 (2026-10-26)

First release.

- MCP server with Streamable HTTP (for claude.ai and remote clients) and stdio (for Claude Desktop on the same machine)
- **Todoist** reminders: create with natural-language or ISO due dates, projects and priority; list with Todoist filters; complete
- **Notion** notes: create pages from simple Markdown (headings, bullets, checkboxes, quotes) under a default or named page; search
- Apple Notes / Apple Reminders fallback: asks which connected app to use instead (or saves to a default)
- Secret-based auth via URL path or `Authorization: Bearer` header
- systemd service, Tailscale Funnel and Cloudflare Tunnel setup guides
- Mock APIs and an end-to-end test
