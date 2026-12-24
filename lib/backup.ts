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
const NAME = /^auto-\d{4}-\d{2}-\d{2}\.json$/;
const dir = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "backups");

export function listBackups(): { name: string; size: number; at: number }[] {
  if (!fs.existsSync(dir())) return [];
  return fs
    .readdirSync(dir())
    .filter((n) => NAME.test(n))
    .sort()
    .reverse()
    .map((name) => {
      const s = fs.statSync(path.join(/*turbopackIgnore: true*/ dir(), name));
      return { name, size: s.size, at: s.mtimeMs };
    });
}

/** The strict name check is what keeps a request inside the backup folder. */
export function readBackup(name: string): string {
  const file = path.join(/*turbopackIgnore: true*/ dir(), name);
  if (!NAME.test(name) || !fs.existsSync(file)) throw new ApiError(404, "This backup does not exist any more.");
  return fs.readFileSync(file, "utf8");
}

/** One file per day, the newest seven stay. Returns the new file's name, or null if there was nothing to do. */
export async function autoBackup(now = new Date()): Promise<string | null> {
  if (!getConfig().settings.autoBackup) return null;
  const name = `auto-${now.toISOString().slice(0, 10)}.json`;
  const file = path.join(/*turbopackIgnore: true*/ dir(), name);
  if (fs.existsSync(file)) return null;
  const text = await makeBackup();
  // An empty database must not push out the copies of a full one.
  if (!JSON.parse(text).chats.length) return null;
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
  for (const old of listBackups().slice(KEEP_BACKUPS)) fs.rmSync(path.join(/*turbopackIgnore: true*/ dir(), old.name), { force: true });
  return name;
}

export function startAutoBackup(): void {
  const run = () => void autoBackup().catch((e) => console.error("Automatic backup failed:", (e as Error).message));
  setTimeout(run, 60_000).unref();
  setInterval(run, 60 * 60 * 1000).unref();
}
