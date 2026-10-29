# Changelog

## 0.1.0 (2026-10-26)

First release.

- MCP server with Streamable HTTP (for claude.ai and remote clients) and stdio (for Claude Desktop on the same machine)
- **Todoist** reminders: create with natural-language or ISO due dates, projects and priority; list with Todoist filters; complete
- **Notion** notes: create pages from simple Markdown (headings, bullets, checkboxes, quotes) under a default or named page; search
- Apple Notes / Apple Reminders fallback: asks which connected app to use instead (or saves to a default)
- Secret-based auth via URL path or `Authorization: Bearer` header
- systemd service, Tailscale Funnel and Cloudflare Tunnel setup guides
- Mock APIs and an end-to-end test
