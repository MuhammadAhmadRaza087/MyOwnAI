import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./env";
import { singleton } from "./singleton";

/** Which devices are signed in. A session that is not in this list is over, whatever its cookie says. */
export type Session = {
  id: string;
  /** Browser and system, such as "Chrome on Android". */
  name: string;
  ip: string;
  /** The password it was made with. A new password has a new number. */
  version: number;
  createdAt: number;
  seenAt: number;
  expires: number;
};

const MAX = 100;
/** The time a device was last seen changes all the time, so it is not written to disk on every request. */
const SAVE_SEEN_MS = 5 * 60_000;

const file = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "sessions.json");
const holder = singleton("sessions", () => ({ list: null as Session[] | null, savedAt: 0 }));

function all(): Session[] {
  if (holder.list) return holder.list;
  try {
    const saved: unknown = JSON.parse(fs.readFileSync(file(), "utf8"));
    holder.list = Array.isArray(saved) ? (saved as Session[]) : [];
  } catch {
    // Missing or damaged: everyone signs in again, which is safe.
    holder.list = [];
  }
  return holder.list;
}

function save(list: Session[], now = Date.now()): void {
  holder.list = list;
  holder.savedAt = now;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${file()}.tmp`, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(`${file()}.tmp`, file());
}

export const findSession = (id: string) => all().find((s) => s.id === id) ?? null;
export const listSessions = (version: number, now = Date.now()) => all().filter((s) => s.version === version && s.expires > now).sort((a, b) => b.seenAt - a.seenAt);

export function addSession(s: Omit<Session, "id" | "seenAt">): Session {
  const added = { ...s, id: crypto.randomBytes(12).toString("base64url"), seenAt: s.createdAt };
  save([added, ...listSessions(s.version, s.createdAt)].slice(0, MAX), s.createdAt);
  return added;
}

/** Ends every session the test picks. Returns how many. */
export function dropSessions(pick: (s: Session) => boolean): number {
  const keep = all().filter((s) => !pick(s));
  const gone = all().length - keep.length;
  if (gone) save(keep);
  return gone;
}

export function touchSession(s: Session, ip: string, now = Date.now()): void {
  const moved = s.ip !== ip;
  s.seenAt = now;
  s.ip = ip;
  if (moved || now - holder.savedAt > SAVE_SEEN_MS) save(all(), now);
}

/** A name the owner recognizes. Browsers tell no more than this, not even the phone's model. */
export function deviceName(agent: string | null): string {
  const ua = agent ?? "";
  const first = (list: [RegExp, string][]) => list.find(([r]) => r.test(ua))?.[1];
  const browser = first([[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\/|Opera/, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]]);
  const system = first([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/CrOS/, "ChromeOS"], [/Mac OS X|Macintosh/, "Mac"], [/Linux/, "Linux"]]);
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? "Unknown device");
}
