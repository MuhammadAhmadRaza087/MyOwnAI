import { api } from "@/lib/api";
import { personaList } from "@/lib/backup";
import { getConfig, updateConfig } from "@/lib/config";

export const GET = api(() => ({ personas: getConfig().personas }));

/** Saves the whole list. */
export const PUT = api(async (req) => {
  const personas = personaList.parse(await req.json());
  return { personas: updateConfig((c) => void (c.personas = personas)).personas };
}, { maxBody: 4 * 1024 * 1024 });
