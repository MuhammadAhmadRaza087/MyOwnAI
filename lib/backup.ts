import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getConfig, updateConfig } from "./config";
import { getStore } from "./db";
import { DATA_DIR } from "./env";
import { ApiError } from "./errors";

const time = z.number().int().nonnegative();
export const personaList = z.array(z.object({ id: z.string().min(1).max(100), name: z.string().trim().min(1, "Enter a name").max(60), prompt: z.string().trim().min(1, "Enter the instructions").max(8000) })).max(50);

/** Fields that came later are optional, so old backups still restore. */
const backup = z.object({
  // The second is the old name of this project.
  app: z.enum(["myownai", "my-own-llm"], "This is not a MyOwnAI backup file"),
  version: z.literal(1),
  chats: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string(),
      model: z.string().nullable(),
      pinned: z.boolean().default(false),
      folder: z.string().max(60).default(""),
      persona: z.string().nullable().default(null),
      createdAt: time,
      updatedAt: time,
    }),
  ),
  messages: z.array(
    z.object({
      id: z.string().min(1),
      chatId: z.string().min(1),
      role: z.enum(["user", "assistant"]),
      content: z.string(),
      reasoning: z.string(),
      model: z.string().nullable(),
      status: z.enum(["done", "stopped", "length"]),
      tokens: z.number().int().nullable(),
      tps: z.number().nullable(),
      createdAt: time,
      extra: z
        .object({
          files: z.array(z.object({ name: z.string(), text: z.string(), tokens: z.number() })).optional(),
          length: z.enum(["short", "normal", "detailed"]).optional(),
          promptTokens: z.number().optional(),
          knowledge: z.string().optional(),
          sources: z.array(z.object({ id: z.number(), doc: z.string(), page: z.number().nullable(), text: z.string() })).optional(),
        })
        .optional(),
    }),
  ),
  personas: personaList.optional(),
});

export async function makeBackup(): Promise<string> {
  return JSON.stringify({ app: "myownai", version: 1, exportedAt: new Date().toISOString(), personas: getConfig().personas, ...(await (await getStore()).exportAll()) });
}

/** Adds what is missing. Nothing that exists is changed. */
export async function restoreBackup(input: unknown): Promise<{ added: number }> {
  const data = backup.parse(input);
  const known = new Set(data.chats.map((c) => c.id));
  const added = await (await getStore()).importAll({ chats: data.chats, messages: data.messages.filter((m) => known.has(m.chatId)) });
  const have = new Set(getConfig().personas.map((p) => p.id));
  const fresh = (data.personas ?? []).filter((p) => !have.has(p.id));
  if (fresh.length) updateConfig((c) => void (c.personas = [...c.personas, ...fresh].slice(0, 50)));
  return { added };
}

export const KEEP_BACKUPS = 7;
/** Backups made by hand stay until the owner deletes them, so a limit keeps them from filling the disk. */
export const MAX_MANUAL = 20;
const NAME = /^(?:auto-\d{4}-\d{2}-\d{2}|manual-\d{4}-\d{2}-\d{2}-\d{6})\.json$/;
const isManual = (name: string) => name.startsWith("manual-");
/** Only the date part, so both kinds sort together. */
const stamp = (name: string) => name.replace(/^[a-z]+-|\.json$/g, "");
const dir = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "backups");

/** Newest first. */
export function listBackups(): { name: string; size: number; at: number; manual: boolean }[] {
  if (!fs.existsSync(dir())) return [];
  return fs
    .readdirSync(dir())
    .filter((n) => NAME.test(n))
    .sort((a, b) => (stamp(a) < stamp(b) ? 1 : -1))
    .map((name) => {
      const s = fs.statSync(path.join(/*turbopackIgnore: true*/ dir(), name));
      return { name, size: s.size, at: s.mtimeMs, manual: isManual(name) };
    });
}

/** The strict name check is what keeps a request inside the backup folder. */
function backupFile(name: string): string {
  const file = path.join(/*turbopackIgnore: true*/ dir(), name);
  if (!NAME.test(name) || !fs.existsSync(file)) throw new ApiError(404, "This backup does not exist any more.");
  return file;
}

export const readBackup = (name: string): string => fs.readFileSync(backupFile(name), "utf8");
export const deleteBackup = (name: string): void => fs.rmSync(backupFile(name));

/** Written next to its place and then moved, so a crash cannot leave half a backup. */
function saveBackup(name: string, text: string): void {
  const file = path.join(/*turbopackIgnore: true*/ dir(), name);
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

/** Made when the owner asks for it. Works with daily backups switched off too. */
export async function manualBackup(now = new Date()): Promise<string> {
  if (listBackups().filter((b) => b.manual).length >= MAX_MANUAL) throw new ApiError(409, `You already have ${MAX_MANUAL} backups of your own. Delete one first.`);
  const text = await makeBackup();
  if (!JSON.parse(text).chats.length) throw new ApiError(400, "There are no chats to back up yet.");
  const name = `manual-${now.toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "")}.json`;
  saveBackup(name, text);
  return name;
}

/** One file per day, the newest seven stay. Those made by hand are not counted. Returns the new file's name, or null if there was nothing to do. */
export async function autoBackup(now = new Date()): Promise<string | null> {
  if (!getConfig().settings.autoBackup) return null;
  const name = `auto-${now.toISOString().slice(0, 10)}.json`;
  if (fs.existsSync(path.join(/*turbopackIgnore: true*/ dir(), name))) return null;
  const text = await makeBackup();
  // An empty database must not push out the copies of a full one.
  if (!JSON.parse(text).chats.length) return null;
  saveBackup(name, text);
  for (const old of listBackups().filter((b) => !b.manual).slice(KEEP_BACKUPS)) fs.rmSync(path.join(/*turbopackIgnore: true*/ dir(), old.name), { force: true });
  return name;
}

export function startAutoBackup(): void {
  const run = () => void autoBackup().catch((e) => console.error("Automatic backup failed:", (e as Error).message));
  setTimeout(run, 60_000).unref();
  setInterval(run, 60 * 60 * 1000).unref();
}
