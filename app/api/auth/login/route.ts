import { z } from "zod";
import { api } from "@/lib/api";
import { checkPassword, clientOf, ensureOwner, loginBlocked, recordLogin, startSession } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { ApiError } from "@/lib/errors";

export const POST = api(
  async (req) => {
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(await req.json());
    const who = clientOf(req);
    if (loginBlocked(who)) throw new ApiError(429, "Too many wrong passwords. Wait 15 minutes and try again.");
    // Counted before the slow hash, so a burst of parallel guesses cannot slip past the limit.
    recordLogin(who, false);
    await ensureOwner();
    if (!(await checkPassword(password, getConfig().owner!.hash))) throw new ApiError(401, "Wrong password.");
    recordLogin(who, true);
    await startSession(req);
  },
  { public: true },
);
