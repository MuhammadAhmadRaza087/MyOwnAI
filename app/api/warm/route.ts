import { cookies } from "next/headers";
import { z } from "zod";
import { api } from "@/lib/api";
import { clientOf, loginBlocked, SESSION_COOKIE, validSession } from "@/lib/auth";
import { activeModel } from "@/lib/models";
import { warmUp } from "@/lib/warm";

/**
 * Loads the model while the owner is still typing the password or the question.
 * Public, because the first happens before sign-in. The answer is always the same, so it tells a stranger nothing.
 */
export const POST = api(
  async (req) => {
    const { model } = z.object({ model: z.string().max(100).optional() }).parse(await req.json());
    const signedIn = validSession((await cookies()).get(SESSION_COOKIE)?.value);
    if (signedIn) warmUp(model ?? activeModel(), true);
    else if (!loginBlocked(clientOf(req))) warmUp(activeModel(), false);
  },
  { public: true },
);
