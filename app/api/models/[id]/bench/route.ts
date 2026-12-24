import { api } from "@/lib/api";
import { benchmark } from "@/lib/generation";

export const POST = api(async (_req, { id }) => ({ tps: await benchmark(id) }));
