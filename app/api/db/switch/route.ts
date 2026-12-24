import { z } from "zod";
import { api } from "@/lib/api";
import { currentTarget, switchDb } from "@/lib/db";
import { readTarget } from "@/lib/db/input";
import { ApiError } from "@/lib/errors";
import { assertIdle } from "@/lib/generation";

export const POST = api(async (req) => {
  const raw = await req.json();
  const { copy } = z.object({ copy: z.boolean() }).parse(raw);
  const target = readTarget(raw);
  assertIdle();
  if (target.kind === "sqlite" && currentTarget().kind === "sqlite") throw new ApiError(409, "You are already using the built-in database.");
  return switchDb(target, copy);
});
