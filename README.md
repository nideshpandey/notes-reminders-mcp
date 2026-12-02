# Notes & Reminders MCP

A self-hosted MCP server that lets an AI assistant save notes and reminders directly into your own apps.
Say "remind me to call mom tomorrow at 6pm" or "note this down" in Claude, and the item is created in
Todoist, Microsoft To Do, Notion, OneNote or Obsidian.

Run it on a Raspberry Pi, home server or VPS. It works with Claude (web, mobile, desktop) and any MCP client.

## Supported apps

| App | Type | Needs |
|---|---|---|
| Todoist | Reminders | API token |
| Microsoft To Do | Reminders | Microsoft sign-in |
| Notion | Notes | Integration token |
| OneNote | Notes | Microsoft sign-in (same as To Do) |
| Obsidian | Notes | Vault folder synced to the server |

Set up only the apps you use. Each app turns on automatically once its token, sign-in or folder is configured.

## How it works

```
Claude (web/mobile/desktop) -> HTTPS -> Tailscale Funnel -> your server :8787 -> app APIs
```

- Due dates like "tomorrow at 6pm" or "every weekday 9:30am" are understood in your time zone.
- Requests for Apple Notes or Apple Reminders save nothing; the assistant asks which connected app to use instead.

## Requirements

- Node.js 20 or newer
- A machine that stays on (a Raspberry Pi 3, 4, 5 or Zero 2 W with 64-bit Raspberry Pi OS works well)
- A free Tailscale account, or a domain on Cloudflare, to make the server reachable

## Setup

### 1. Install

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
git clone https://github.com/nideshpandey/notes-reminders-mcp.git
cd notes-reminders-mcp
npm ci && npm run build
```

### 2. Configure

```bash
cp .env.example .env
cp config.example.json config.json
npm run gen-secret        # paste the output into MCP_SECRET in .env
```

Edit `config.json`:

| Key | Description |
|---|---|
| `timezone` | Your IANA time zone, for example `Asia/Kathmandu` or `Europe/London` |
| `defaults.reminders` | `todoist` or `microsoft_todo` |
| `defaults.notes` | `notion`, `onenote` or `obsidian` |
| `appleFallback.mode` | `ask` (assistant asks which app to use) or `default` (uses the apps set in `appleFallback`) |

### 3. Connect your apps

**Todoist**
1. Todoist > Settings > Integrations > Developer: copy the API token into `TODOIST_API_TOKEN` in `.env`.
2. Todoist > Settings > General: set your time zone.

**Notion**
1. Create an internal integration at https://www.notion.so/profile/integrations and copy the secret into `NOTION_TOKEN`.
2. Create a page for new notes, open its `...` menu > Connections, and add your integration.
3. Put the page ID (last 32 characters of the page URL) in `notion.parentPageId` in `config.json`.

**Obsidian**
1. Sync your vault to the server, for example with Syncthing (`sudo apt install syncthing`) or Git.
   A vault stored only in iCloud cannot be reached from Linux.
2. Set `obsidian.vaultPath` in `config.json`. Optional: `defaultFolder` (default `Inbox`).
3. If you run the server as a service, add the vault path to `ReadWritePaths` in the service file (step 4).

**Microsoft To Do and OneNote**
1. Personal accounts only: sign up at https://azure.microsoft.com/free to get a free directory.
   Microsoft no longer allows app registrations without one.
2. At https://entra.microsoft.com go to App registrations > New registration.
   Choose "Accounts in any organizational directory and personal Microsoft accounts" and register.
3. Copy the Application (client) ID into `MS_CLIENT_ID` in `.env`.
4. Under Authentication > Advanced settings, set "Allow public client flows" to Yes and save.
5. On the server, run `npm run login microsoft`, open https://microsoft.com/devicelogin, enter the code and sign in.

Optional settings: `microsoftTodo.defaultList` and `onenote.defaultSection` (format `Notebook/Section`).
Check what is enabled with `npm run login status`.

Test the server:

```bash
npm start
curl http://127.0.0.1:8787/health     # in a second terminal, should return "ok":true
```

### 4. Run as a service

```bash
sudo cp deploy/notes-mcp.service /etc/systemd/system/
sudo nano /etc/systemd/system/notes-mcp.service    # replace "pi" with your username in all 4 places
sudo systemctl daemon-reload
sudo systemctl enable --now notes-mcp
```

View logs with `journalctl -u notes-mcp -f`.

### 5. Make it reachable

Using Tailscale Funnel (free, no domain needed):

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                  # open the link and approve the device
sudo tailscale funnel --bg 8787
```

The first time, follow the printed link to enable HTTPS and Funnel, then run the last command again.
It prints your address, for example `https://raspberrypi.tail1234.ts.net`. Open `/health` on that address from
another network to confirm it works. A new address can take a few minutes to become reachable.

Alternative: Cloudflare Tunnel with your own domain. See `deploy/cloudflared-config.example.yml`.

### 6. Connect Claude

In claude.ai, open Settings > Connectors > Add custom connector and enter:

```
https://<your-address>/mcp/<MCP_SECRET>
```

This works on the web, mobile and desktop apps. Allow the tools when Claude first asks.

Other MCP clients can use `https://<your-address>/mcp` with the header `Authorization: Bearer <MCP_SECRET>`.
To use Claude Desktop on the same machine without a tunnel, run the server with `node dist/server.js --stdio`.

### 7. Install the skill (recommended)

The `skill/notes-reminders` folder is an Agent Skill that teaches Claude when and how to use these tools.
With it, Claude shows a preview and asks your permission before saving, asks about unclear times
("9 AM or 9 PM?"), handles several items at once, and never claims something was saved when it was not.

claude.ai (web, mobile, desktop):

```bash
cd skill && zip -r notes-reminders.zip notes-reminders
```

Then go to Customize > Skills > + > Create skill > Upload a skill and choose `notes-reminders.zip`.
Skills need code execution turned on (Settings > Capabilities).

Claude Code:

```bash
cp -r skill/notes-reminders ~/.claude/skills/
```

The skill only adds guidance. The connector from step 6 is still required. Without the skill, the tools
still work; just be explicit, for example "create a reminder ..." or "save a note ...".

## Run with Docker (optional)

Instead of steps 1 and 4, you can run the server in Docker. Do steps 2 and 3 first so `.env` and
`config.json` exist, then:

```bash
mkdir -p data
docker build -t notes-reminders-mcp .
docker run -d --name notes-mcp --restart unless-stopped \
  -v "$PWD/.env:/app/.env:ro" \
  -v "$PWD/config.json:/app/config.json:ro" \
  -v "$PWD/data:/app/data" \
  -p 127.0.0.1:8787:8787 \
  notes-reminders-mcp node dist/server.js
```

- `node dist/server.js` at the end starts HTTP mode. Without it, the image starts in stdio mode.
- The port is published on `127.0.0.1` only, so Tailscale Funnel (step 5) works the same way.
- Obsidian: also mount your vault, for example `-v /home/pi/ObsidianVault:/vault`, and set
  `obsidian.vaultPath` to `/vault`.
- Microsoft sign-in: `docker exec -it notes-mcp npm run login microsoft`.
- The container runs as user ID 1000. If `data/` or your vault belongs to another user, run
  `sudo chown 1000:1000 data`.
- To update: `git pull`, run `docker build` again, then `docker rm -f notes-mcp` and the `docker run` command again.

## Usage

| Tool | Purpose |
|---|---|
| `create_reminder` | Create a task with optional due time, repeat, list and priority |
| `list_reminders` | Show upcoming tasks or search them |
| `complete_reminder` | Mark a task as done |
| `create_note` | Save a note, optionally into a folder, section or page |
| `search_notes` | Find existing notes |
| `list_apps` | Show connected apps, lists, folders and the current time |

Example prompts:

- "Remind me every Monday at 9am to water the plants"
- "Add buy rice to my Shopping list in Microsoft To Do"
- "Save these meeting notes in Obsidian under Work/Meetings"
- "What is on my to-do list today?"

With the skill installed, Claude shows a preview first and saves after you reply "yes". A successful save
always replies with "Reminder created in ..." or "Note saved in ...".

## Updating

```bash
git pull && npm ci && npm run build && sudo systemctl restart notes-mcp
```

Your `.env`, `config.json` and sign-ins are kept.

## Security

- The connector URL contains your secret. Keep it private, and change `MCP_SECRET` if it leaks.
- The server listens only on `127.0.0.1` and rejects requests without the secret.
- `.env`, `config.json` and `data/` (sign-in tokens) are excluded from Git. Never commit them.

## Troubleshooting

| Problem | Fix |
|---|---|
| Address not reachable | Run `tailscale funnel status`; it must show "Funnel on". Wait a few minutes for DNS. |
| Claude replies but nothing is saved | Ask it to "save it", or install the skill (step 7) |
| Wrong due time | Check `timezone` in `config.json` and the time zone in Todoist |
| List, project or section not found | Ask "which apps are connected?" to see the exact names |
| Notion page not found | Share the page with your integration (`...` > Connections) |
| Obsidian write error | Add the vault path to `ReadWritePaths` and restart the service |
| Microsoft sign-in expired | Run `npm run login microsoft` again |
| Microsoft error AADSTS7000218 | Enable "Allow public client flows" |

## Development

```bash
node test/mock-apis.mjs     # fake Todoist, Notion and Microsoft APIs on port 9911
```

Run the server against the mocks with `TODOIST_BASE_URL`, `NOTION_BASE_URL`, `MS_LOGIN_BASE_URL` and
`MS_GRAPH_BASE_URL` pointing to `http://127.0.0.1:9911` (Microsoft paths: `/mslogin` and `/v1.0`), then run
`MCP_URL=http://127.0.0.1:8787/mcp/<secret> node test/smoke-all.mjs`.

To add an app, implement `RemindersProvider` or `NotesProvider` from `src/providers/types.ts` and register it in
`src/providers/index.ts`.

## Roadmap

- Apple Notes and Apple Reminders through a separate Mac server
- TickTick and Google Tasks
- Prebuilt Docker image on GitHub Container Registry

## License

MIT
