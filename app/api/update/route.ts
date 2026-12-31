import { api } from "@/lib/api";
import { checkUpdate, checkUpdateNow } from "@/lib/update";

export const GET = api(() => checkUpdate());

/** Asks now, without waiting for the next daily look. */
export const POST = api(() => checkUpdateNow());
