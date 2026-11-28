import type { AppConfig } from "../config.js";
import { secrets } from "../config.js";
import { tokenStore, type StoredToken } from "./tokenStore.js";

/**
 * Microsoft sign-in for To Do + OneNote using the OAuth 2.0 device code flow,
 * which suits a server with no screen: run `npm run login microsoft`, then
 * enter the shown code at microsoft.com/devicelogin on any device.
 */

export const MS_APP = "microsoft";
export const MS_SCOPES = "offline_access User.Read Tasks.ReadWrite Notes.ReadWrite";

function loginBase(cfg: AppConfig): string {
  const base = process.env.MS_LOGIN_BASE_URL ?? "https://login.microsoftonline.com";
  return `${base}/${cfg.microsoft?.tenant ?? "common"}/oauth2/v2.0`;
}

function clientId(): string {
  const id = secrets.msClientId;
  if (!id) throw new Error("MS_CLIENT_ID is not set in .env (see README → Microsoft To Do & OneNote).");
  return id;
}

async function postForm(url: string, form: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: "invalid_response", error_description: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

function toStored(body: any, previous?: StoredToken): StoredToken {
  return {
    accessToken: body.access_token,
    // Microsoft rotates refresh tokens; keep the old one if a new one is not returned.
    refreshToken: body.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
    scope: body.scope,
    account: previous?.account,
  };
}

export function isMicrosoftSignedIn(): boolean {
  return Boolean(secrets.msClientId) && tokenStore.has(MS_APP);
}

let refreshing: Promise<string> | undefined;

/** Returns a valid access token, refreshing it when it is about to expire. */
export async function getMicrosoftToken(cfg: AppConfig, forceRefresh = false): Promise<string> {
  const stored = tokenStore.get(MS_APP);
  if (!stored) throw new Error("Microsoft is not signed in. On the server run: npm run login microsoft");
  if (!forceRefresh && stored.expiresAt - 5 * 60_000 > Date.now()) return stored.accessToken;

  if (!refreshing) {
    refreshing = (async () => {
      if (!stored.refreshToken) throw new Error("Microsoft sign-in expired. On the server run: npm run login microsoft");
      const { status, body } = await postForm(`${loginBase(cfg)}/token`, {
        client_id: clientId(),
        grant_type: "refresh_token",
        refresh_token: stored.refreshToken,
        scope: MS_SCOPES,
      });
      if (status !== 200 || !body.access_token) {
        throw new Error(
          `Microsoft sign-in expired or was revoked (${body.error ?? status}). On the server run: npm run login microsoft`,
        );
      }
      const next = toStored(body, stored);
      tokenStore.set(MS_APP, next);
      return next.accessToken;
    })().finally(() => {
      refreshing = undefined;
    });
  }
  return refreshing;
}

/** Interactive device-code login, used by `npm run login microsoft`. */
export async function microsoftDeviceLogin(cfg: AppConfig, print: (s: string) => void = console.log): Promise<StoredToken> {
  const id = clientId();
  const start = await postForm(`${loginBase(cfg)}/devicecode`, { client_id: id, scope: MS_SCOPES });
  if (start.status !== 200) {
    throw new Error(`Could not start Microsoft sign-in: ${start.body.error_description ?? start.body.error ?? start.status}`);
  }
  const { device_code, user_code, verification_uri, expires_in, interval } = start.body;

  print("");
  print("  1. On any phone or computer, open:  " + verification_uri);
  print("  2. Enter this code:                " + user_code);
  print("  3. Sign in with the Microsoft account that has your To Do / OneNote, and accept.");
  print("");
  print("Waiting for you to finish signing in…");

  let wait = (Number(interval) || 5) * 1000;
  const deadline = Date.now() + (Number(expires_in) || 900) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait));
    const { status, body } = await postForm(`${loginBase(cfg)}/token`, {
      client_id: id,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code,
    });
    if (status === 200 && body.access_token) {
      const token = toStored(body);
      token.account = await whoAmI(token.accessToken).catch(() => undefined);
      tokenStore.set(MS_APP, token);
      return token;
    }
    if (body.error === "authorization_pending") continue;
    if (body.error === "slow_down") {
      wait += 5000;
      continue;
    }
    if (body.error === "authorization_declined") throw new Error("Sign-in was declined.");
    if (body.error === "expired_token") throw new Error("The code expired. Run the login again.");
    throw new Error(`Microsoft sign-in failed: ${body.error_description ?? body.error ?? status}`);
  }
  throw new Error("The code expired. Run the login again.");
}

async function whoAmI(accessToken: string): Promise<string | undefined> {
  const base = process.env.MS_GRAPH_BASE_URL ?? "https://graph.microsoft.com/v1.0";
  const res = await fetch(`${base}/me?$select=displayName,userPrincipalName,mail`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return undefined;
  const me: any = await res.json();
  return me.userPrincipalName ?? me.mail ?? me.displayName;
}
