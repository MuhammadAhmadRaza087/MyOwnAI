import crypto from "node:crypto";
import { z } from "zod";
import { api } from "@/lib/api";
import { findModel } from "@/lib/catalog";
import { getConfig } from "@/lib/config";
import { getStore } from "@/lib/db";
import { isInstalled } from "@/lib/engine";
import { ApiError } from "@/lib/errors";
import { fileRoom } from "@/lib/files";
import { hasBase } from "@/lib/knowledge";
import { assertIdle, estimateTokens, startGeneration } from "@/lib/generation";
import type { Message } from "@/lib/types";

const lengths = z.enum(["short", "normal", "detailed"]).default("normal");
const knowledge = z.string().max(100).nullable().default(null);
const body = z.union([
  z.object({ regenerate: z.literal(true), chatId: z.string(), model: z.string(), thinking: z.boolean(), length: lengths, knowledge }),
  z.object({
    regenerate: z.undefined().optional(),
    chatId: z.string().nullable(),
    /** The id of an earlier message that this one replaces. */
    edit: z.string().optional(),
    content: z.string().trim().min(1, "Write a message first").max(200_000),
    model: z.string(),
    thinking: z.boolean(),
    length: lengths,
    /** The knowledge base to search for this question. */
    knowledge,
    /** Only for a new chat. Later changes go to /api/chats/[id]. */
    persona: z.string().max(100).nullable().default(null),
    files: z.array(z.object({ name: z.string().min(1).max(120), text: z.string().min(1).max(4_000_000), tokens: z.number() })).max(10).default([]),
  }),
]);

const titleFrom = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}...` : line;
};

/** Saves the message and starts the answer. Read the answer itself from /api/chat/[id]/stream. */
export const POST = api(async (req) => {
  const input = body.parse(await req.json());
  const model = findModel(input.model);
  if (!isInstalled(input.model)) throw new ApiError(409, "This model is not installed. Pick another one or download it.");
  assertIdle();
  if (input.knowledge && !hasBase(input.knowledge)) throw new ApiError(404, "This knowledge base was deleted. Choose another one.");
  const files = input.regenerate ? [] : input.files.map((f) => ({ ...f, tokens: estimateTokens(f.text) }));
  const room = fileRoom(Math.min(getConfig().settings.contextSize, model.maxContext));
  const used = files.reduce((n, f) => n + f.tokens, 0);
  if (used > room) throw new ApiError(400, `The files are too long: about ${used} tokens, and ${room} fit. Use a part of them, or raise the context size in Settings.`);
  const store = await getStore();
  const now = Date.now();
  let chatId = input.chatId;
  let messageId: string | null = null;
  if (chatId && !(await store.getChat(chatId))) throw new ApiError(404, "This chat does not exist.");
  if (input.regenerate) {
    const all = await store.messages(input.chatId);
    const last = all.at(-1);
    if (last?.role === "assistant") await store.deleteMessage(last.id);
    const question = last?.role === "assistant" ? all.at(-2) : last;
    // These are saved with the question, so a new choice has to replace them there.
    const base = input.knowledge ?? undefined;
    if (question && ((question.extra?.length ?? "normal") !== input.length || question.extra?.knowledge !== base)) await store.replaceMessages([question.id], { ...question, extra: { ...question.extra, length: input.length, knowledge: base } });
  } else {
    if (!chatId) {
      if (input.edit) throw new ApiError(400, "Only a message in an existing chat can be edited.");
      chatId = crypto.randomUUID();
      await store.createChat({ id: chatId, title: titleFrom(input.content), model: input.model, pinned: false, folder: "", persona: input.persona, createdAt: now, updatedAt: now });
    }
    messageId = crypto.randomUUID();
    const message: Message = { id: messageId, chatId, role: "user", content: input.content, reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: now, extra: { length: input.length, ...(input.knowledge ? { knowledge: input.knowledge } : {}), ...(files.length ? { files } : {}) } };
    if (input.edit) {
      const all = await store.messages(chatId);
      const from = all.findIndex((m) => m.id === input.edit && m.role === "user");
      if (from < 0) throw new ApiError(404, "This message does not exist any more. Reload the page.");
      // An edit changes the words. The attached files stay.
      if (all[from].extra?.files) message.extra = { ...message.extra, files: all[from].extra.files };
      await store.replaceMessages(
        all.slice(from).map((m) => m.id),
        message,
      );
      // An automatic title follows the first message. A name the owner chose stays.
      const chat = await store.getChat(chatId);
      if (from === 0 && chat?.title === titleFrom(all[0].content)) await store.updateChat(chatId, { title: titleFrom(input.content) });
    } else await store.addMessage(message);
  }
  await store.updateChat(chatId!, { model: input.model, updatedAt: now });
  startGeneration(chatId!, input.model, input.thinking);
  return { chatId, messageId };
}, { maxBody: 64 * 1024 * 1024 });
