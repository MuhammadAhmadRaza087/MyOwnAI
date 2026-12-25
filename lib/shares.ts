import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allModels } from "./catalog";
import { getStore } from "./db";
import { DATA_DIR } from "./env";
import { ApiError } from "./errors";
import { singleton } from "./singleton";
import type { Message, ShareView } from "./types";

/** A link that lets anyone read one chat. The text stays in the database, so a deleted message is gone from the link too. */
type Share = {
  /** The secret part of the link. */
  id: string;
  chatId: string;
  /** Kept from the moment of sharing, so a later private name does not show up. */
  title: string;
  /** Only these messages are shown. What is written later stays private until the owner adds it. */
  messages: string[];
  createdAt: number;
};

/** All that a visitor gets. Thinking, files, passages from documents and personas are never part of it. */
export type SharedChat = { title: string; createdAt: number; messages: { id: string; role: Message["role"]; content: string; model: string }[] };

const file = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "shares.json");
const holder = singleton("shares", () => ({ list: null as Share[] | null }));

function all(): Share[] {
  if (holder.list) return holder.list;
  try {
    const saved: unknown = JSON.parse(fs.readFileSync(file(), "utf8"));
    holder.list = Array.isArray(saved) ? (saved as Share[]) : [];
  } catch {
    // Missing or damaged: no link works, which is safe.
    holder.list = [];
  }
  return holder.list;
}

function save(list: Share[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${file()}.tmp`, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(`${file()}.tmp`, file());
  holder.list = list;
}

export const sharedChatIds = () => all().map((s) => s.chatId);

export async function shareOf(chatId: string): Promise<ShareView | null> {
  const share = all().find((s) => s.chatId === chatId);
  if (!share) return null;
  const now = (await (await getStore()).messages(chatId)).filter((m) => m.content);
  return { id: share.id, createdAt: share.createdAt, waiting: now.filter((m) => !share.messages.includes(m.id)).length };
}

/** Makes the link, or brings the one that exists up to date. The address stays the same. */
export async function shareChat(chatId: string): Promise<ShareView> {
  const store = await getStore();
  const chat = await store.getChat(chatId);
  if (!chat) throw new ApiError(404, "This chat does not exist.");
  const messages = (await store.messages(chatId)).filter((m) => m.content);
  if (!messages.some((m) => m.role === "assistant")) throw new ApiError(409, "This chat has no answer to share yet.");
  const old = all().find((s) => s.chatId === chatId);
  const share: Share = { id: old?.id ?? crypto.randomBytes(16).toString("base64url"), chatId, title: chat.title, messages: messages.map((m) => m.id), createdAt: Date.now() };
  save([share, ...all().filter((s) => s.chatId !== chatId)]);
  return { id: share.id, createdAt: share.createdAt, waiting: 0 };
}

/** The old link never works again. Sharing the chat once more makes a new one. */
export function unshareChat(chatId: string): void {
  if (all().some((s) => s.chatId === chatId)) save(all().filter((s) => s.chatId !== chatId));
}

export async function readShare(id: string): Promise<SharedChat | null> {
  const share = all().find((s) => s.id === id);
  if (!share) return null;
  const wanted = new Set(share.messages);
  const messages = (await (await getStore()).messages(share.chatId)).filter((m) => wanted.has(m.id));
  if (!messages.length) return null;
  const names = new Map(allModels().map((m) => [m.id, m.name]));
  return {
    title: share.title,
    createdAt: share.createdAt,
    // Field by field on purpose: a field added to messages later must not become public by itself.
    messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, model: (m.model && (names.get(m.model) ?? m.model)) || "" })),
  };
}
