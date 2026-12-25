import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./env";
import { singleton } from "./singleton";
import type { CatalogModel } from "./catalog";
import type { Persona, Settings } from "./types";

export type DbConfig = { kind: "sqlite" } | { kind: "postgres" | "oracle"; secret: string };

export type Config = {
  /** scrypt hash only. The password itself is never stored. */
  owner: { hash: string; version: number } | null;
  settings: Settings;
  db: DbConfig;
  customModels: CatalogModel[];
  speeds: Record<string, number>;
  readSpeeds: Record<string, number>;
  personas: Persona[];
};

export const DEFAULT_SETTINGS: Settings = {
  systemPrompt: "You are a helpful assistant. Answer clearly and get to the point. Reply in the language the user writes in.",
  temperature: null,
  contextSize: 8192,
  activeModel: null,
  unloadAfter: 15,
  thinking: false,
  length: "normal",
  voiceInput: false,
  voiceLang: "",
  autoBackup: true,
  updateCheck: true,
  // GPT-5.4 mini list price in December 2026. The owner can change it on the Usage page.
  price: { input: 0.75, output: 4.5 },
};

export const DEFAULT_PERSONAS: Persona[] = [
  { id: "code-reviewer", name: "Code Reviewer", prompt: "Act as a senior developer reviewing code. Point out bugs first, then security problems, then readability. For each one, name the line, say what goes wrong and show the fix. If the code is fine, say so." },
  { id: "urdu-translator", name: "Urdu Translator", prompt: "Translate everything the user sends. If it is English, translate it to natural Urdu in Urdu script. If it is Urdu or Roman Urdu, translate it to natural English. Reply with the translation only." },
  { id: "email-writer", name: "Email Writer", prompt: "Write emails from the user's notes. Be polite, clear and short. Start with a subject line. Do not invent names, dates or promises. Put anything missing in [brackets]." },
  { id: "simple-teacher", name: "Simple Teacher", prompt: "Explain things to a beginner. Use short sentences, everyday words and one small example. Explain any technical word the first time you use it." },
];

const file = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "config.json");

function load(): Config {
  let saved: Partial<Config> = {};
  try {
    saved = JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch (e) {
    // A missing file is a first run. A damaged one must not be silently replaced with defaults.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`Cannot read ${file()}: ${(e as Error).message}`);
  }
  return {
    owner: saved.owner ? { hash: saved.owner.hash, version: saved.owner.version } : null,
    settings: { ...DEFAULT_SETTINGS, ...saved.settings },
    db: saved.db ?? { kind: "sqlite" },
    customModels: saved.customModels ?? [],
    speeds: saved.speeds ?? {},
    readSpeeds: saved.readSpeeds ?? {},
    personas: saved.personas ?? DEFAULT_PERSONAS,
  };
}

const holder = singleton("config", () => ({ value: null as Config | null }));

export function getConfig(): Config {
  return (holder.value ??= load());
}

export function updateConfig(change: (c: Config) => void): Config {
  // Read again first: scripts/set-password.mjs may have written a new password since the last time.
  const next = fs.existsSync(file()) ? load() : structuredClone(getConfig());
  change(next);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
  return (holder.value = next);
}

const keyHolder = singleton("secret", () => ({ value: null as Buffer | null }));

/** Random key made on first run. Signs sessions and encrypts the database password. */
export function secretKey(): Buffer {
  if (keyHolder.value) return keyHolder.value;
  const p = path.join(/*turbopackIgnore: true*/ DATA_DIR, "secret.key");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    fs.writeFileSync(p, crypto.randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const key = Buffer.from(fs.readFileSync(p, "utf8").trim(), "hex");
  if (key.length !== 32) throw new Error(`${p} is damaged`);
  return (keyHolder.value = key);
}

export function encrypt(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function decrypt(sealed: string): string {
  const raw = Buffer.from(sealed, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", secretKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
