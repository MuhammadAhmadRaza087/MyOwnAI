import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { encrypt, getConfig, updateConfig } from "@/lib/config";
import { makeBackup } from "@/lib/backup";
import { getStore, switchDb } from "@/lib/db";
import { FailoverStore } from "@/lib/db/failover";
import { Store, type ChatStore } from "@/lib/db/store";
import type { Chat, Message } from "@/lib/types";

const chat = (id: string, more: Partial<Chat> = {}): Chat => ({ id, title: `Title ${id}`, model: "m", pinned: false, folder: "", persona: null, createdAt: 1, updatedAt: 1, ...more });
const msg = (id: string, chatId: string, at = 1): Message => ({ id, chatId, role: "user", content: id, reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: at });

let n = 0;
let file = "";
let db: Store;
let mode: "up" | "refuses" | "silent" = "up";
let stores: ChatStore[] = [];

/** A database on another machine, which can refuse or go silent at any moment, also after it was opened. */
async function connect(): Promise<ChatStore> {
  const gate = async () => {
    if (mode === "refuses") throw new Error("connection refused");
    if (mode === "silent") await new Promise(() => {});
  };
  await gate();
  return new Proxy(db, {
    get(target, key) {
      if (key === "close") return async () => {};
      const value = target[key as keyof Store] as unknown;
      return typeof value === "function" ? async (...args: unknown[]) => (await gate(), (value as (...a: unknown[]) => unknown).apply(target, args)) : value;
    },
  });
}

function guard(): FailoverStore {
  const s = new FailoverStore({ kind: "oracle", open: connect, file, limitMs: 150, retryMs: 30 });
  stores.push(s);
  return s;
}

beforeEach(async () => {
  file = path.join(process.env.DATA_DIR!, `waiting-${n++}.db`);
  mode = "up";
  db = await Store.sqlite(":memory:");
  await db.createChat(chat("old"));
  await db.addMessage(msg("old1", "old"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  for (const s of stores) await s.close();
  stores = [];
  await db.close();
  vi.restoreAllMocks();
});
const back = (s: FailoverStore) => vi.waitFor(() => expect(s.offline).toBeNull(), { timeout: 3000 });
const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

test.each(["refuses", "silent"] as const)("a database that %s: chats go on here and move over once", async (how) => {
  const s = guard();
  expect(ids(await s.listChats())).toEqual(["old"]);
  mode = how;
  expect(await Promise.all([s.listChats(), s.listChats()])).toEqual([[], []]);
  expect(s.offline?.kind).toBe("oracle");
  await s.createChat(chat("new"));
  await s.addMessage(msg("new1", "new"));
  expect(ids(await s.messages("new"))).toEqual(["new1"]);
  mode = "up";
  await back(s);
  expect(ids(await s.listChats())).toEqual(["new", "old"]);
  expect(ids(await db.messages("new"))).toEqual(["new1"]);
  // Nothing stays behind that could bring a deleted chat back later.
  await s.deleteChat("new");
  const again = guard();
  expect(ids(await again.listChats())).toEqual(["old"]);
  expect(again.offline).toBeNull();
});

test("a database that is down from the start does not stop the app", async () => {
  mode = "refuses";
  const s = guard();
  await s.createChat(chat("new"));
  expect(ids(await s.listChats())).toEqual(["new"]);
  expect(s.offline?.reason).toMatch(/refused/);
});

test("chats that are only in the database are never faked, changed or left out of a backup", async () => {
  const s = guard();
  await s.listChats();
  mode = "refuses";
  for (const work of [() => s.getChat("old"), () => s.messages("old"), () => s.updateChat("old", { title: "x" }), () => s.deleteChat("old"), () => s.deleteMessage("old1"), () => s.replaceMessages(["old1"], msg("r", "old")), () => s.exportAll()])
    await expect(work()).rejects.toMatchObject({ status: 503 });
  mode = "up";
  await back(s);
  expect((await s.getChat("old"))?.title).toBe("Title old");
  expect(ids(await s.messages("old"))).toEqual(["old1"]);
});

test("an answer that finishes during an outage ends up in its own chat", async () => {
  const s = guard();
  await s.getChat("old");
  mode = "refuses";
  await s.addMessage(msg("answer", "old", 5));
  await s.updateChat("old", { updatedAt: 5 });
  expect((await s.listChats())[0].title).toBe("Title old");
  // The rest of this chat is elsewhere, so it cannot be deleted or renamed from here.
  await expect(s.deleteChat("old")).rejects.toMatchObject({ status: 503 });
  await expect(s.updateChat("old", { title: "x" })).rejects.toMatchObject({ status: 503 });
  mode = "up";
  await back(s);
  expect(ids(await db.messages("old"))).toEqual(["answer", "old1"]);
  expect(await db.getChat("old")).toEqual(chat("old", { updatedAt: 5 }));
});

test("chats that wait survive a restart, and a write that did arrive is not doubled", async () => {
  const first = guard();
  mode = "refuses";
  await first.createChat(chat("new"));
  await first.addMessage(msg("new1", "new"));
  await first.close();
  await db.createChat(chat("new"));
  mode = "up";
  const second = guard();
  await second.listChats();
  await back(second);
  expect(ids(await second.listChats())).toEqual(["new", "old"]);
  expect(ids(await second.messages("new"))).toEqual(["new1"]);
});

test("messages written while chats move over are not lost", async () => {
  const s = guard();
  mode = "refuses";
  await s.createChat(chat("new"));
  mode = "up";
  for (let i = 0; i < 60; i++) {
    await s.addMessage(msg(`n${i}`, "new", i));
    await new Promise((ok) => setTimeout(ok, 2));
  }
  await back(s);
  expect(await db.messages("new")).toHaveLength(60);
});

test("a refused value is an error, not an outage", async () => {
  const s = guard();
  await expect(s.createChat(chat("old"))).rejects.toThrow();
  expect(s.offline).toBeNull();
});

test("the app runs with an unreachable database, and leaving it takes the waiting chats along", async () => {
  const config = { host: "127.0.0.1", port: 9, database: "d", user: "u", password: "p", ssl: "disable" };
  updateConfig((c) => void (c.db = { kind: "postgres", secret: encrypt(JSON.stringify(config)) }));
  const s = await getStore();
  await s.createChat(chat("w"));
  expect(s.offline).toMatchObject({ kind: "postgres", reason: expect.stringMatching(/Nothing is answering/) });
  await expect(makeBackup()).rejects.toMatchObject({ status: 503 });
  // A copy would miss the chats in the database, so it is refused and nothing changes.
  await expect(switchDb({ kind: "sqlite" }, true)).rejects.toMatchObject({ status: 503 });
  expect(getConfig().db.kind).toBe("postgres");
  expect(ids(await (await getStore()).listChats())).toEqual(["w"]);
  await switchDb({ kind: "sqlite" }, false);
  const now = await getStore();
  expect(now.kind).toBe("sqlite");
  expect(ids(await now.listChats())).toEqual(["w"]);
  const waiting = await Store.sqlite(path.join(process.env.DATA_DIR!, "waiting.db"));
  expect(await waiting.listChats()).toEqual([]);
  await waiting.close();
  await now.close();
  expect(fs.existsSync(path.join(process.env.DATA_DIR!, "chats.db"))).toBe(true);
});
