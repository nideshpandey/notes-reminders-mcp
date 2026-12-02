import { timingSafeEqual } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, secrets } from "./config.js";
import { buildProviders } from "./providers/index.js";
import { registerTools } from "./tools.js";

const VERSION = "0.2.1";
const cfg = loadConfig();
const providers = buildProviders(cfg);

function createServer(): McpServer {
  const server = new McpServer(
    { name: "notes-reminders", version: VERSION },
    {
      instructions:
        "Saves the user's notes and reminders to their apps. Whenever the user asks to be reminded of something " +
        "or to note/save something, call create_reminder or create_note instead of only replying in chat. " +
        "Apple Notes and Apple Reminders are not available from this server; if the user asks for them, the tool " +
        "will explain which other app to offer.",
    },
  );
  registerTools(server, cfg, providers);
  return server;
}

function log(...args: unknown[]) {
  // stdout is reserved for the protocol in stdio mode, so always log to stderr.
  console.error(new Date().toISOString(), ...args);
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ------------------------------------------------------------------ stdio mode
// `node dist/server.js --stdio` lets you test the same tools in Claude Desktop locally.
// Exit cleanly on Ctrl+C or `docker stop` (Node ignores SIGTERM by default when it runs as PID 1).
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(0));

if (process.argv.includes("--stdio")) {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  log(`notes-reminders MCP ${VERSION} running on stdio`);
} else {
  startHttp();
}

// ------------------------------------------------------------------- HTTP mode
function startHttp() {
  const secret = secrets.mcpSecret;
  const isLocalOnly = ["127.0.0.1", "localhost", "::1"].includes(cfg.server.host);
  if (!secret || secret.length < 24) {
    if (process.env.ALLOW_NO_AUTH === "1" && isLocalOnly) {
      log("WARNING: running without MCP_SECRET (ALLOW_NO_AUTH=1). Do not expose this port.");
    } else {
      log("ERROR: set MCP_SECRET in .env to a long random string (npm run gen-secret).");
      process.exit(1);
    }
  }

  /**
   * Two ways to authenticate, because clients differ:
   *  1. Secret in the URL path:  https://mcp.example.com/mcp/<MCP_SECRET>
   *     (claude.ai custom connectors cannot send custom headers)
   *  2. Header: Authorization: Bearer <MCP_SECRET>  on https://mcp.example.com/mcp
   */
  function auth(req: Request, res: Response, next: NextFunction) {
    if (!secret) return next();
    const pathSecret = typeof req.params.secret === "string" ? req.params.secret : undefined;
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if ((pathSecret && safeEqual(pathSecret, secret)) || (header && safeEqual(header, secret))) return next();
    log(`401 ${req.method} ${req.ip}`);
    res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
  }

  async function handleMcp(req: Request, res: Response) {
    // Stateless mode: a fresh server + transport per request. Simple and robust on a Pi.
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      log("MCP request failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  }

  function methodNotAllowed(_req: Request, res: Response) {
    res
      .status(405)
      .set("Allow", "POST")
      .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server)" }, id: null });
  }

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      version: VERSION,
      reminders: providers.available().reminders.map((p) => p.id),
      notes: providers.available().notes.map((p) => p.id),
    });
  });

  for (const path of ["/mcp", "/mcp/:secret"]) {
    app.post(path, auth, handleMcp);
    app.get(path, auth, methodNotAllowed);
    app.delete(path, auth, methodNotAllowed);
  }

  app.listen(cfg.server.port, cfg.server.host, () => {
    log(`notes-reminders MCP ${VERSION} listening on http://${cfg.server.host}:${cfg.server.port}/mcp`);
    const a = providers.available();
    log(`reminders: ${a.reminders.map((p) => p.name).join(", ") || "none"}`);
    log(`notes: ${a.notes.map((p) => p.name).join(", ") || "none"}`);
    for (const p of a.unconfigured) log(`not set up: ${p.name} (${p.setupHint})`);
  });
}
