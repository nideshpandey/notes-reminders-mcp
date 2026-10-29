import type { AppConfig } from "../config.js";
import { UnavailableHereError } from "./types.js";

/**
 * Apple Notes and Apple Reminders only work on a Mac (AppleScript / EventKit).
 * On the Pi they are listed as destinations so the model recognises the request,
 * but every call returns a fallback instruction instead of creating anything.
 */
export const APPLE_IDS = ["apple_notes", "apple_reminders"] as const;
export type AppleId = (typeof APPLE_IDS)[number];

export function isApple(id: string): id is AppleId {
  return (APPLE_IDS as readonly string[]).includes(id);
}

export function appleUnavailable(
  id: AppleId,
  cfg: AppConfig,
  alternatives: { id: string; name: string }[],
): UnavailableHereError {
  const label = id === "apple_notes" ? "Apple Notes" : "Apple Reminders";
  const fallbackId = id === "apple_notes" ? cfg.appleFallback.notes : cfg.appleFallback.reminders;
  const list = alternatives.map((a) => `${a.name} (${a.id})`).join(", ") || "none configured";

  return new UnavailableHereError(
    `${label} can only be used from the Claude Desktop app on the user's Mac, not from this server. ` +
      `Nothing was saved. Ask the user which of these apps to use instead: ${list}` +
      (alternatives.some((a) => a.id === fallbackId) ? ` (their usual fallback is ${fallbackId})` : "") +
      `. Then call this tool again with that app.`,
  );
}
