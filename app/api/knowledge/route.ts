import { z } from "zod";
import { api } from "@/lib/api";
import { createBase, knowledgeView } from "@/lib/knowledge";

export const GET = api(() => knowledgeView());
export const POST = api(async (req) => createBase(z.object({ name: z.string().trim().min(1, "Enter a name").max(60) }).parse(await req.json()).name));
