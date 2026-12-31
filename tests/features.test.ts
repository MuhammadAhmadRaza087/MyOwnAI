import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, expect, test } from "vitest";
import { autoBackup, deleteBackup, KEEP_BACKUPS, listBackups, makeBackup, manualBackup, MAX_MANUAL, readBackup, restoreBackup } from "@/lib/backup";
import { getConfig, updateConfig } from "@/lib/config";
import { getStore } from "@/lib/db";
import { Store } from "@/lib/db/store";
import { readFile } from "@/lib/files";
import { promptText } from "@/lib/generation";
import type { Chat, Message } from "@/lib/types";
import { checkUpdate, checkUpdateNow, isNewer } from "@/lib/update";
import { summarize } from "@/lib/usage";

const dir = process.env.DATA_DIR!;
const chat = (id: string, more: Partial<Chat> = {}): Chat => ({ id, title: id, model: "m", pinned: false, folder: "", persona: null, createdAt: 1, updatedAt: 1, ...more });
const msg = (id: string, chatId: string, more: Partial<Message> = {}): Message => ({ id, chatId, role: "user", content: "hi", reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: 1, ...more });
afterAll(async () => (await getStore()).close());

test("a database made by the first version opens with its chats and gets the new columns", async () => {
  const file = path.join(dir, "old.db");
  const raw = new Database(file);
  raw.exec(`create table mol_chats (id text primary key, title text not null, model text, created_at bigint not null, updated_at bigint not null);
    create table mol_messages (id text primary key, chat_id text not null references mol_chats(id) on delete cascade, role text not null, content text not null, reasoning text not null, model text, status text not null, tokens integer, tps double precision, created_at bigint not null);
    insert into mol_chats values ('a','Old chat','m',5,6);
    insert into mol_messages values ('1','a','user','salam','',null,'done',null,null,5);`);
  raw.close();
  for (let opens = 0; opens < 2; opens++) {
    const s = await Store.sqlite(file);
    expect(await s.listChats()).toEqual([chat("a", { title: "Old chat", createdAt: 5, updatedAt: 6 })]);
    expect((await s.messages("a"))[0]).toEqual(msg("1", "a", { content: "salam", createdAt: 5 }));
    await s.close();
  }
});

test("files, the wanted length and personas reach the model, the same way every time", () => {
  const m = msg("1", "a", { content: "Sum it up", extra: { length: "short", files: [{ name: "a.txt", text: "BODY", tokens: 2 }] } });
  expect(promptText(m)).toBe("[Start of file: a.txt]\nBODY\n[End of file: a.txt]\n\nSum it up\n\n(Answer in at most three short sentences.)");
  expect(promptText(msg("2", "a"))).toBe("hi");
});

/** The smallest PDF with one line of text, so no binary file is needed here. */
function tinyPdf(text: string): Uint8Array {
  const stream = text ? `BT /F1 24 Tf 20 100 Td (${text}) Tj ET` : "";
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

test("reads PDF and text by content, and refuses the rest with a clear reason", async () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect((await readFile("wrong-name.txt", tinyPdf("Hello from PDF"))).text).toBe("Hello from PDF");
  await expect(readFile("scan.pdf", tinyPdf(""))).rejects.toThrow(/no text/);
  await expect(readFile("x.pdf", bytes("%PDF-1.4 broken"))).rejects.toThrow(/could not be read/);
  const f = await readFile("a[1]\n.py", bytes("\uFEFFprint('سلام')\r\nx"));
  expect(f).toMatchObject({ name: "a 1 .py", text: "print('سلام')\nx" });
  expect(f.tokens).toBeGreaterThan(5);
  expect((await readFile("u16.txt", new Uint8Array([0xff, 0xfe, 0x41, 0, 0x42, 0]))).text).toBe("AB");
  await expect(readFile("a.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1]))).rejects.toThrow(/Only PDF/);
  await expect(readFile("a.txt", bytes("  \n"))).rejects.toThrow(/empty/);
});

test("usage is grouped by the owner's own day, and speed is weighted by tokens", () => {
  const now = Date.UTC(2026, 11, 23, 12);
  const late = Date.UTC(2026, 11, 22, 20); // already the 23rd in Karachi
  const row = (tokens: number, tps: number | null, createdAt: number, model = "a") => ({ tokens, tps, createdAt, model, promptTokens: 10 });
  const rows = [row(100, 10, late), row(10, 1, now), row(5, null, now, "b"), row(7, 7, now - 90 * 86_400_000)];
  const u = summarize(rows, -300, now);
  expect(u.days).toHaveLength(30);
  expect(u.days.at(-1)).toEqual({ day: "2026-12-23", tokens: 115, answers: 3 });
  expect(summarize(rows, 0, now).days.at(-2)).toEqual({ day: "2026-12-22", tokens: 100, answers: 1 });
  expect(u.total).toEqual({ tokens: 122, promptTokens: 40, answers: 4, seconds: 21 });
  expect(u.models.map((m) => [m.id, m.tps])).toEqual([["a", 5.6], ["b", null]]);
});

test("automatic backups run once a day, keep seven and restore what is missing", async () => {
  const day = (n: number) => new Date(Date.UTC(2026, 11, n, 9));
  expect(await autoBackup(day(1))).toBeNull(); // nothing to save yet
  const s = await getStore();
  await s.createChat(chat("k", { pinned: true, folder: "Work", persona: "p" }));
  await s.addMessage(msg("k1", "k", { extra: { files: [{ name: "f", text: "a\u0000b", tokens: 1 }], length: "short" } }));
  for (let n = 1; n <= 10; n++) expect(await autoBackup(day(n))).toBe(`auto-2026-12-${String(n).padStart(2, "0")}.json`);
  expect(await autoBackup(day(10))).toBeNull();
  expect(listBackups()).toHaveLength(KEEP_BACKUPS);
  const newest = listBackups()[0].name;
  await s.deleteChat("k");
  updateConfig((c) => void (c.personas = []));
  expect(await restoreBackup(JSON.parse(readBackup(newest)))).toEqual({ added: 1 });
  expect(await s.getChat("k")).toEqual(chat("k", { pinned: true, folder: "Work", persona: "p" }));
  expect((await s.messages("k"))[0].extra).toEqual({ files: [{ name: "f", text: "ab", tokens: 1 }], length: "short" });
  expect(getConfig().personas.length).toBeGreaterThan(0);
  expect(() => readBackup("../config.json")).toThrow(/does not exist/);
  updateConfig((c) => void (c.settings.autoBackup = false));
  expect(await autoBackup(day(20))).toBeNull();
});

test("backups made by hand stay out of the seven, and any backup can be deleted", async () => {
  const at = (day: number, second = 0) => new Date(Date.UTC(2026, 10, day, 9, 30, second));
  const autos = () => listBackups().filter((b) => !b.manual).map((b) => b.name);
  const before = autos();
  // Automatic backups are still switched off here, and one made by hand works anyway.
  const mine = await manualBackup(at(1));
  expect(mine).toBe("manual-2026-11-01-093000.json");
  expect(JSON.parse(readBackup(mine)).chats).toHaveLength(1);
  updateConfig((c) => void (c.settings.autoBackup = true));
  await autoBackup(new Date(Date.UTC(2026, 11, 25)));
  updateConfig((c) => void (c.settings.autoBackup = false));
  expect(autos()).toEqual(["auto-2026-12-25.json", ...before.slice(0, KEEP_BACKUPS - 1)]);
  expect(listBackups().at(-1)).toMatchObject({ name: mine, manual: true });
  for (let n = 1; n < MAX_MANUAL; n++) await manualBackup(at(2, n));
  await expect(manualBackup(at(3))).rejects.toThrow(/Delete one first/);
  deleteBackup(mine);
  deleteBackup("auto-2026-12-25.json");
  expect(listBackups().map((b) => b.name)).not.toContain(mine);
  expect(autos()).toEqual(before.slice(0, KEEP_BACKUPS - 1));
  expect(() => deleteBackup(mine)).toThrow(/does not exist/);
  for (const bad of ["../config.json", "..\\config.json", "manual-2026-11-01-093000.json/../../config.json"]) expect(() => deleteBackup(bad)).toThrow(/does not exist/);
  expect(fs.existsSync(path.join(dir, "config.json"))).toBe(true);
});

test("a backup from the first version still restores", async () => {
  const old = { app: "my-own-llm", version: 1, chats: [{ id: "o", title: "O", model: null, createdAt: 1, updatedAt: 1 }], messages: [{ id: "o1", chatId: "o", role: "user", content: "x", reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: 1 }] };
  expect(await restoreBackup(old)).toEqual({ added: 1 });
  await expect(restoreBackup({ ...old, app: "other" })).rejects.toThrow();
  expect(JSON.parse(await makeBackup()).app).toBe("myownai");
  expect(JSON.parse(await makeBackup()).chats.map((c: Chat) => c.id)).toContain("o");
});

test("an update is announced only when it is newer, and never when switched off", async () => {
  expect(isNewer("0.2.0", "0.1.9")).toBe(true);
  expect(isNewer("0.10.0", "0.9.0")).toBe(true);
  expect(isNewer("0.1.0", "0.1.0")).toBe(false);
  expect(isNewer("<b>9.9.9</b>", "0.1.0")).toBe(false);
  let hits = 0;
  const server = http.createServer((_q, r) => (hits++, r.end('{"version":"99.0.0"}'))).listen(0);
  await new Promise((r) => server.once("listening", r));
  process.env.UPDATE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  expect((await checkUpdate(1000)).latest).toBe("99.0.0");
  expect((await checkUpdate(2000)).latest).toBe("99.0.0");
  expect(hits).toBe(1);
  updateConfig((c) => void (c.settings.updateCheck = false));
  expect((await checkUpdate(1e13)).latest).toBeNull();
  expect(hits).toBe(1);
  // The button asks every time, also when the daily look is off, and the daily look then waits its usual time.
  expect((await checkUpdateNow(5000)).latest).toBe("99.0.0");
  expect((await checkUpdateNow(6000)).latest).toBe("99.0.0");
  expect(hits).toBe(3);
  updateConfig((c) => void (c.settings.updateCheck = true));
  await checkUpdate(7000);
  expect(hits).toBe(3);
  const url = process.env.UPDATE_URL;
  process.env.UPDATE_URL = "http://127.0.0.1:9/";
  await expect(checkUpdateNow()).rejects.toThrow(/did not answer/);
  process.env.UPDATE_URL = url;
  server.close();
  expect(fs.existsSync(path.join(dir, "config.json"))).toBe(true);
});
