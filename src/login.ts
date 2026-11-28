/**
 * Sign in to apps that need OAuth.
 *
 *   npm run login microsoft     sign in for Microsoft To Do + OneNote
 *   npm run login status        show which apps are signed in
 *   npm run login logout microsoft
 */
import { loadConfig } from "./config.js";
import { MS_APP, microsoftDeviceLogin } from "./auth/microsoft.js";
import { tokenStore } from "./auth/tokenStore.js";
import { buildProviders } from "./providers/index.js";

const cfg = loadConfig();
const [cmd, arg] = process.argv.slice(2);

async function main() {
  switch (cmd) {
    case "microsoft":
    case "ms": {
      const t = await microsoftDeviceLogin(cfg);
      console.log(`\nSigned in to Microsoft${t.account ? ` as ${t.account}` : ""}. Microsoft To Do and OneNote are now enabled.`);
      console.log("No restart needed; the server picks this up on the next request.");
      return;
    }
    case "logout": {
      if (arg !== "microsoft") throw new Error("Usage: npm run login logout microsoft");
      tokenStore.remove(MS_APP);
      console.log("Signed out of Microsoft.");
      return;
    }
    case "status":
    case undefined: {
      const a = buildProviders(cfg).available();
      const ms = tokenStore.get(MS_APP);
      console.log("Enabled:");
      for (const p of [...a.reminders, ...a.notes]) {
        const who = (p.id === "microsoft_todo" || p.id === "onenote") && ms?.account ? ` (${ms.account})` : "";
        console.log(`  ✓ ${p.name}${who}`);
      }
      if (a.unconfigured.length) {
        console.log("Not set up:");
        for (const p of a.unconfigured) console.log(`  · ${p.name}: ${p.setupHint}`);
      }
      if (!cmd) console.log("\nTo sign in: npm run login microsoft");
      return;
    }
    default:
      throw new Error(`Unknown app "${cmd}". Available: microsoft`);
  }
}

main().catch((err) => {
  console.error(`\nError: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
