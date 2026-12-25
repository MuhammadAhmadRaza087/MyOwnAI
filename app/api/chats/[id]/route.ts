import { z } from "zod";
import { api } from "@/lib/api";
import { getStore } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { lastError, liveChatId } from "@/lib/generation";
import { unshareChat } from "@/lib/shares";

export const GET = api(async (_req, { id }) => {
  const store = await getStore();
  // Checked first: if the answer finishes in between, it is already in the messages below.
  const live = liveChatId() === id;
  const chat = await store.getChat(id);
  if (!chat) throw new ApiError(404, "This chat does not exist.");
  // The text of attached files can be long and the page only shows their names.
  const messages = (await store.messages(id)).map((m) => (m.extra?.files ? { ...m, extra: { ...m.extra, files: m.extra.files.map((f) => ({ ...f, text: "" })) } } : m));
  return { chat, messages, live, error: lastError(id) };
});

export const PATCH = api(async (req, { id }) => {
  const change = z
    .object({ title: z.string().trim().min(1, "Enter a name").max(120), pinned: z.boolean(), folder: z.string().trim().max(60), persona: z.string().max(100).nullable() })
    .partial()
    .parse(await req.json());
  await (await getStore()).updateChat(id, change);
});

export const DELETE = api(async (_req, { id }) => {
  if (liveChatId() === id) throw new ApiError(409, "This chat is still being answered. Stop it first.");
  await (await getStore()).deleteChat(id);
  // Or the link would work again if the chat came back from a backup.
  unshareChat(id);
});
