import { z } from "zod";
import { api } from "@/lib/api";
import { getConfig, updateConfig } from "@/lib/config";
import { syncEngine } from "@/lib/engine";
import { assertIdle } from "@/lib/generation";
import { switchModel } from "@/lib/warm";

const patch = z
  .object({
    systemPrompt: z.string().max(20_000),
    temperature: z.number().min(0).max(2).nullable(),
    contextSize: z.number().int().min(2048).max(131_072),
    activeModel: z.string().max(100).nullable(),
    unloadAfter: z.number().int().min(0).max(1440),
    thinking: z.boolean(),
    length: z.enum(["short", "normal", "detailed"]),
    voiceInput: z.boolean(),
    voiceLang: z.string().regex(/^([a-z]{2,3}(-[A-Z]{2})?)?$/),
    autoBackup: z.boolean(),
    updateCheck: z.boolean(),
    price: z.object({ input: z.number().min(0).max(10_000), output: z.number().min(0).max(10_000) }),
  })
  .partial();

export const GET = api(() => getConfig().settings);

export const PATCH = api(async (req) => {
  const change = patch.parse(await req.json());
  const resize = change.contextSize !== undefined && change.contextSize !== getConfig().settings.contextSize;
  // A new context size makes the engine reload the model, which would cut off a running answer.
  if (resize) assertIdle();
  const { settings } = updateConfig((c) => void Object.assign(c.settings, change));
  if (resize) await syncEngine();
  // Not awaited: loading goes on while the owner types the question.
  if (change.activeModel) void switchModel(change.activeModel);
  return settings;
});
