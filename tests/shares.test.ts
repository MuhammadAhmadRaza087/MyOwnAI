import fs from "node:fs";
import path from "node:path";
import { afterAll, expect, test } from "vitest";
import { getStore } from "@/lib/db";
import { readShare, shareChat, sharedChatIds, shareOf, unshareChat } from "@/lib/shares";
import type { Message } from "@/lib/types";

let at = 1;
const say = async (chatId: string, id: string, role: Message["role"], content: string, more: Partial<Message> = {}) =>
  (await getStore()).addMessage({ id, chatId, role, content, reasoning: "", model: role === "user" ? null : "m", status: "done", tokens: null, tps: null, createdAt: at++, ...more });
const chat = async (id: string) => (await getStore()).createChat({ id, title: `Title ${id}`, model: "m", pinned: false, folder: "secret-folder", persona: "secret-persona", createdAt: 1, updatedAt: 1 });
afterAll(async () => (await getStore()).close());

test("a link shows questions and answers, and nothing private", async () => {
  await chat("a");
  await say("a", "a1", "user", "question", { extra: { files: [{ name: "secret-name.pdf", text: "secret-text", tokens: 1 }], knowledge: "secret-base" } });
  await say("a", "a2", "assistant", "answer", { reasoning: "secret-thought", extra: { sources: [{ id: 1, doc: "secret-doc", page: 1, text: "secret-passage" }] } });
  const { id } = await shareChat("a");
  expect(id).toMatch(/^[\w-]{22}$/);
  const seen = await readShare(id);
  expect(seen?.messages.map((m) => m.content)).toEqual(["question", "answer"]);
  expect(JSON.stringify(seen)).not.toContain("secret");
  expect(sharedChatIds()).toEqual(["a"]);
});

test("later messages and a new name stay private until the owner adds them", async () => {
  const { id } = (await shareOf("a"))!;
  await say("a", "a3", "user", "private question");
  await say("a", "a4", "assistant", "private answer");
  await (await getStore()).updateChat("a", { title: "Private name" });
  expect((await readShare(id))?.messages).toHaveLength(2);
  expect((await readShare(id))?.title).toBe("Title a");
  expect((await shareOf("a"))?.waiting).toBe(2);
  expect((await shareChat("a")).id).toBe(id);
  expect((await readShare(id))?.messages).toHaveLength(4);
});

test("a deleted message leaves the link, and a stopped link never comes back", async () => {
  const { id } = (await shareOf("a"))!;
  await (await getStore()).deleteMessage("a4");
  expect((await readShare(id))?.messages.map((m) => m.id)).toEqual(["a1", "a2", "a3"]);
  unshareChat("a");
  expect(await readShare(id)).toBeNull();
  const again = await shareChat("a");
  expect(again.id).not.toBe(id);
  expect(await readShare(id)).toBeNull();
  expect(JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR!, "shares.json"), "utf8"))).toHaveLength(1);
});

test("a chat without an answer or without itself cannot be shared", async () => {
  await chat("b");
  await say("b", "b1", "user", "hello");
  await expect(shareChat("b")).rejects.toThrow("no answer");
  await expect(shareChat("nope")).rejects.toThrow("does not exist");
  const { id } = (await shareOf("a"))!;
  await (await getStore()).deleteChat("a");
  expect(await readShare(id)).toBeNull();
  for (const odd of ["", "a", "__proto__", "../config"]) expect(await readShare(odd)).toBeNull();
});
