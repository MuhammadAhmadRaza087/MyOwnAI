import { z } from "zod";
import { api } from "@/lib/api";
import { addCustomModel } from "@/lib/catalog";

export const POST = api(async (req) => {
  const { url } = z.object({ url: z.string().min(1, "Paste a link").max(1000) }).parse(await req.json());
  return { id: (await addCustomModel(url)).id };
});
