import { api } from "@/lib/api";

/** An open page asks this every few seconds, so a device that was signed out leaves by itself. It does not count as using the app. */
export const GET = api(() => ({ ok: true }), { quiet: true });
