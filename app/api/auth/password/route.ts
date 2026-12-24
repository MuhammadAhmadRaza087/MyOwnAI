import { z } from "zod";
import { api } from "@/lib/api";
import { checkPassword, clientOf, loginBlocked, recordLogin, setPassword, startSession, weakPassword } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { ApiError } from "@/lib/errors";

const body = z.object({ current: z.string().max(200), next: z.string().max(1000) });

export const POST = api(async (req) => {
  const { current, next } = body.parse(await req.json());
  // Same limit as signing in, or a stolen session could be used to guess the password.
  const who = clientOf(req);
  if (loginBlocked(who)) throw new ApiError(429, "Too many wrong passwords. Wait 15 minutes and try again.");
  recordLogin(who, false);
  if (!(await checkPassword(current, getConfig().owner!.hash))) throw new ApiError(400, "Your current password is wrong.");
  recordLogin(who, true);
  const weak = weakPassword(next);
  if (weak) throw new ApiError(400, weak);
  await setPassword(next);
  // Every other device is signed out. Keep this one in.
  await startSession(req);
});
