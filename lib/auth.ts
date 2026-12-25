import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getConfig, secretKey, updateConfig } from "./config";
import { addSession, deviceName, dropSessions, findSession, type Session } from "./sessions";
import { singleton } from "./singleton";

export const SESSION_COOKIE = "mol_session";
export const SESSION_SECONDS = 60 * 60 * 24 * 30;

/** Says what is wrong with a new password, or null. Keep it the same as in scripts/set-password.mjs. */
export function weakPassword(p: string): string | null {
  if (p.length < 10) return "Use at least 10 characters.";
  if (p.length > 200) return "Use at most 200 characters.";
  const rest = p.toLowerCase().replace(/passwor[dt]|p[a@]ssw[o0]rd|qwerty(uiop)?|asdfgh(jkl)?|12345\d*|admin|welcome|letmein|iloveyou|myown(llm|ai)|pakistan/g, "");
  return rest.length < 6 || new Set(rest).size < 5 ? "This password is too easy to guess. Three or four random words work well." : null;
}

const scrypt = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, fail) =>
    crypto.scrypt(password.normalize("NFKC"), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? fail(e) : ok(k))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt)).toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, "hex")), Buffer.from(hash, "hex"));
}

const sign = (text: string) => crypto.createHmac("sha256", secretKey()).update(text).digest("base64url");

/** First run without the installer: make up a password and print it once. */
export async function ensureOwner(): Promise<void> {
  if (getConfig().owner) return;
  const password = crypto.randomBytes(9).toString("base64url");
  await setPassword(password);
  console.log(`\n  MyOwnAI: your password is  ${password}\n  Change it in Settings after you sign in.\n`);
}

export async function setPassword(password: string): Promise<void> {
  const hash = await hashPassword(password);
  updateConfig((c) => {
    c.owner = { hash, version: (c.owner?.version ?? 0) + 1 };
  });
}

/** Makes every session made so far invalid. */
export function endSessions(): void {
  updateConfig((c) => c.owner && void c.owner.version++);
  dropSessions(() => true);
}

export async function startSession(req: Request): Promise<void> {
  // Signing in again in the same browser replaces its old entry.
  const old = await currentSession();
  if (old) dropSessions((s) => s.id === old.id);
  const ip = clientOf(req);
  (await cookies()).set(SESSION_COOKIE, createSession(Date.now(), { name: deviceName(req.headers.get("user-agent")), ip: ip === "local" ? "" : ip }), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.headers.get("x-forwarded-proto") === "https",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}

export function createSession(now = Date.now(), from = { name: "Unknown device", ip: "" }): string {
  const version = getConfig().owner?.version ?? 0;
  const { id, expires } = addSession({ ...from, version, createdAt: now, expires: now + SESSION_SECONDS * 1000 });
  const body = `${version}.${Math.floor(expires / 1000)}.${id}`;
  return `${body}.${sign(`session:${body}`)}`;
}

/** The session a cookie stands for, or null if it is forged, too old or was ended. */
export function sessionOf(token: string | undefined, now = Date.now()): Session | null {
  const [version, expires, id, sig] = (token ?? "").split(".");
  if (!sig) return null;
  const want = Buffer.from(sign(`session:${version}.${expires}.${id}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return Number(expires) * 1000 > now && Number(version) === getConfig().owner?.version ? findSession(id) : null;
}
export const validSession = (token: string | undefined, now = Date.now()) => !!sessionOf(token, now);
export const currentSession = async () => sessionOf((await cookies()).get(SESSION_COOKIE)?.value);

/** Caddy appends the real client address, so the last entry is the one to trust. */
export function clientOf(req: Request): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "local";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  // One IPv6 customer owns a whole /64 and could use a new address for every guess.
  const [left, right] = ip.split("::").map((s) => s.split(":").filter(Boolean));
  const all = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return all.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
}

const MAX_FAILS = 8;
const WINDOW_MS = 15 * 60 * 1000;
const fails = singleton("login_fails", () => new Map<string, { count: number; until: number }>());

export function loginBlocked(who: string, now = Date.now()): boolean {
  const f = fails.get(who);
  return !!f && f.until > now && f.count >= MAX_FAILS;
}

export function recordLogin(who: string, ok: boolean, now = Date.now()): void {
  for (const [k, f] of fails) if (f.until <= now) fails.delete(k);
  if (ok) return void fails.delete(who);
  fails.set(who, { count: (fails.get(who)?.count ?? 0) + 1, until: now + WINDOW_MS });
}
