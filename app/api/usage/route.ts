import { api } from "@/lib/api";
import { getStore } from "@/lib/db";
import { summarize } from "@/lib/usage";

export const GET = api(async (req) => {
  const offset = Number(new URL(req.url).searchParams.get("offset"));
  return summarize(await (await getStore()).usage(), Math.abs(offset) <= 840 ? offset : 0);
});
