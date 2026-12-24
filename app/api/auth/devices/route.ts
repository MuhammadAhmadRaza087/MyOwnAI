import { api } from "@/lib/api";
import { endSessions, startSession } from "@/lib/auth";

/** Signs every other device out and keeps this one in. */
export const DELETE = api(async (req) => {
  endSessions();
  await startSession(req);
});
