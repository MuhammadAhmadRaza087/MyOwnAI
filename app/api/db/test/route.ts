import { api } from "@/lib/api";
import { openTarget } from "@/lib/db";
import { readTarget } from "@/lib/db/input";

/** Opens the database and creates the tables, so a pass here means the switch will work too. */
export const POST = api(async (req) => {
  const store = await openTarget(readTarget(await req.json()));
  try {
    return { chats: (await store.listChats()).length };
  } finally {
    await store.close();
  }
});
