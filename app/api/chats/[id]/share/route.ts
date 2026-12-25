import { api } from "@/lib/api";
import { shareChat, shareOf, unshareChat } from "@/lib/shares";

export const GET = api(async (_req, { id }) => ({ share: await shareOf(id) }));
export const POST = api(async (_req, { id }) => ({ share: await shareChat(id) }));
export const DELETE = api((_req, { id }) => unshareChat(id));
