import { api } from "@/lib/api";
import { getStore } from "@/lib/db";
import { liveChatId } from "@/lib/generation";
import { sharedChatIds } from "@/lib/shares";

export const GET = api(async (req) => {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return { chats: await (await getStore()).listChats(q.slice(0, 200)), live: liveChatId(), shared: sharedChatIds() };
});
