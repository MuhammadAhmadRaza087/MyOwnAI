import { z } from "zod";
import { api } from "@/lib/api";
import { deleteBase, renameBase } from "@/lib/knowledge";

export const PATCH = api(async (req, { id }) => renameBase(id, z.object({ name: z.string().trim().min(1, "Enter a name").max(60) }).parse(await req.json()).name));
export const DELETE = api((_req, { id }) => deleteBase(id));
