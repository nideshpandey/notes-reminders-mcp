import * as chrono from "chrono-node";

/**
 * Turns what the user said ("tomorrow at 6pm", "every Monday 9am", ISO strings)
 * into concrete dates for apps that cannot parse natural language themselves
 * (Microsoft To Do, OneNote…). Todoist parses natural language on its own.
 */

export type Weekday = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";
const WEEKDAYS: Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export interface Recurrence {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  daysOfWeek?: Weekday[];
  /** The original phrase, e.g. "every Monday". */
  text: string;
}

export interface ParsedDue {
  /** The exact moment (meaningful when hasTime is true). */
  instant: Date;
  hasTime: boolean;
  /** YYYY-MM-DD in the user's time zone. */
  localDate: string;
  /** YYYY-MM-DDTHH:mm:ss in the user's time zone. */
  localDateTime: string;
  recurrence?: Recurrence;
}

/** Offset of `tz` from UTC in minutes at `at` (e.g. Asia/Kathmandu → 345). */
export function tzOffsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** Wall-clock date and time of `at` in `tz`. */
export function localParts(at: Date, tz: string): { date: string; time: string; weekday: Weekday } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "long",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
    weekday: get("weekday").toLowerCase() as Weekday,
  };
}

/** Human-friendly display, e.g. "Tue, Oct 27, 2026, 18:00". */
export function formatInTz(at: Date, tz: string, withTime = true): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  }).format(at);
}

const RECURRENCE_RE =
  /\b(?:every\s+(?:(\d+|other)\s+)?(day|days|weekday|weekdays|week|weeks|month|months|year|years|(?:(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?s?(?:\s*(?:,|and|&)\s*)?)+)|daily|weekly|monthly|yearly|annually)\b/i;

function dayFromToken(tok: string): Weekday | undefined {
  const t = tok.toLowerCase().slice(0, 3);
  return WEEKDAYS.find((d) => d.startsWith(t));
}

function parseRecurrence(text: string): { recurrence?: Recurrence; rest: string } {
  const m = text.match(RECURRENCE_RE);
  if (!m) return { rest: text };
  const phrase = m[0];
  const rest = (text.slice(0, m.index) + " " + text.slice((m.index ?? 0) + phrase.length)).replace(/\s+/g, " ").trim();
  const lower = phrase.toLowerCase();
  const interval = m[1] === "other" ? 2 : m[1] ? Number(m[1]) : 1;
  const unit = (m[2] ?? lower).toLowerCase();

  let recurrence: Recurrence;
  if (/^(daily|days?)$/.test(unit)) recurrence = { frequency: "daily", interval, text: phrase };
  else if (/^weekdays?$/.test(unit))
    recurrence = { frequency: "weekly", interval: 1, daysOfWeek: ["monday", "tuesday", "wednesday", "thursday", "friday"], text: phrase };
  else if (/^(weekly|weeks?)$/.test(unit)) recurrence = { frequency: "weekly", interval, text: phrase };
  else if (/^(monthly|months?)$/.test(unit)) recurrence = { frequency: "monthly", interval, text: phrase };
  else if (/^(yearly|annually|years?)$/.test(unit)) recurrence = { frequency: "yearly", interval, text: phrase };
  else {
    const days = [...new Set(unit.split(/[^a-z]+/i).map(dayFromToken).filter((d): d is Weekday => Boolean(d)))];
    recurrence = { frequency: "weekly", interval, daysOfWeek: days, text: phrase };
  }
  return { recurrence, rest };
}

/**
 * Parse a due phrase in the user's time zone.
 * Throws a message the model can act on when the phrase is not understood.
 */
export function parseDue(input: string, tz: string, now: Date = new Date()): ParsedDue {
  const text = input.trim();
  const { recurrence, rest } = parseRecurrence(text);

  // For "every Monday 9am" the start is the next Monday; for "every day at 8" it is the next 8:00.
  let toParse = rest;
  if (recurrence?.daysOfWeek?.length && !/\b(on|from|starting)\b/i.test(rest)) {
    const next = nextWeekday(recurrence.daysOfWeek, tz, now);
    toParse = `${next} ${rest}`.trim();
  }

  let instant: Date | undefined;
  let hasTime = false;

  if (toParse) {
    const parse = (offset: number) => chrono.parse(toParse, { instant: now, timezone: offset }, { forwardDate: true })[0];
    let r = parse(tzOffsetMinutes(tz, now));
    // Re-parse with the offset that applies on the target date (DST changes).
    if (r) {
      const targetOffset = tzOffsetMinutes(tz, r.start.date());
      if (targetOffset !== tzOffsetMinutes(tz, now)) r = parse(targetOffset) ?? r;
    }
    if (r) {
      instant = r.start.date();
      hasTime = r.start.isCertain("hour");
    }
  } else if (recurrence) {
    // "every day" with no time: start today.
    instant = now;
    hasTime = false;
  }

  if (!instant) {
    throw new Error(
      `Could not understand the due date "${input}". Ask the user to clarify, or pass it as an ISO 8601 date-time ` +
        `with offset (e.g. 2026-11-01T10:00:00${offsetString(tzOffsetMinutes(tz, now))}) or a plain date (2026-11-01).`,
    );
  }

  const lp = localParts(instant, tz);
  return {
    instant,
    hasTime,
    localDate: lp.date,
    localDateTime: `${lp.date}T${lp.time}`,
    recurrence,
  };
}

function nextWeekday(days: Weekday[], tz: string, now: Date): string {
  const today = localParts(now, tz).weekday;
  const idx = WEEKDAYS.indexOf(today);
  for (let i = 0; i < 7; i++) {
    const d = WEEKDAYS[(idx + i) % 7];
    if (days.includes(d)) return i === 0 ? "today" : d;
  }
  return "";
}

export function offsetString(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
