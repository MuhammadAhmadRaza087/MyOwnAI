import { api } from "@/lib/api";
import { getStore } from "@/lib/db";
import { liveChatId } from "@/lib/generation";
import { sharedChatIds } from "@/lib/shares";

export const GET = api(async (req) => {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const store = await getStore();
  const chats = await store.listChats(q.slice(0, 200));
  return { chats, live: liveChatId(), shared: sharedChatIds(), offline: store.offline ?? null };
});
