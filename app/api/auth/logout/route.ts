import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { currentSession, SESSION_COOKIE } from "@/lib/auth";
import { dropSessions } from "@/lib/sessions";

export const POST = api(
  async () => {
    const mine = await currentSession();
    // Ended on the server too, so a copy of the cookie is worth nothing.
    if (mine) dropSessions((s) => s.id === mine.id);
    (await cookies()).delete(SESSION_COOKIE);
  },
  { public: true },
);
