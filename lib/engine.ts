import fs from "node:fs";
import path from "node:path";
import { allModels, EMBEDDER } from "./catalog";
import { getConfig } from "./config";
import { ENGINE_MODELS_DIR, ENGINE_URL, MODELS_DIR } from "./env";
import { ApiError } from "./errors";
import { singleton } from "./singleton";

/** Talks to llama.cpp's llama-server running in router mode. */

export const modelPath = (id: string) => path.join(/*turbopackIgnore: true*/ MODELS_DIR, `${id}.gguf`);
export const isInstalled = (id: string) => fs.existsSync(modelPath(id));

/** A stopping model first saves the chats it has read. The engine's own limit of 10 seconds cuts that off on a slow disk. */
const STOP_SECONDS = 60;
/** Small batches keep the "Reading" percentage moving on a slow CPU. */
const CHAT_BATCH = 128;

/** The engine reads this file to learn which models exist and how to run them. */
export function presetText(models: { id: string; maxContext: number }[], contextSize: number, dir = ENGINE_MODELS_DIR): string {
  const sections = models.map((m) => `[${m.id}]\nmodel = ${dir.replaceAll("\\", "/")}/${m.id}.gguf\nctx-size = ${Math.min(contextSize, m.maxContext)}\nbatch-size = ${CHAT_BATCH}\nubatch-size = ${CHAT_BATCH}\nstop-timeout = ${STOP_SECONDS}\n`);
  return `version = 1\n\n${sections.join("\n")}`;
}

/** The search model runs beside the chat model. It needs a whole piece in one batch, and gives its RAM back when idle. */
export const embedderPreset = (dir = ENGINE_MODELS_DIR) =>
  `\n[${EMBEDDER.id}]\nmodel = ${dir.replaceAll("\\", "/")}/${EMBEDDER.id}.gguf\nembeddings = true\nctx-size = ${EMBEDDER.maxContext}\nbatch-size = ${EMBEDDER.maxContext}\nubatch-size = ${EMBEDDER.maxContext}\ncache-ram = 0\nsleep-idle-seconds = 300\n`;

export function writePresets(): void {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const file = path.join(/*turbopackIgnore: true*/ MODELS_DIR, "presets.ini");
  const text = presetText(allModels().filter((m) => isInstalled(m.id)), getConfig().settings.contextSize) + (isInstalled(EMBEDDER.id) ? embedderPreset() : "");
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

export async function engine(pathname: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${ENGINE_URL}${pathname}`, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init.headers } });
  } catch (e) {
    if (init.signal?.aborted && (e as Error).name !== "TimeoutError") throw e;
    throw new ApiError(503, "The model engine is not answering. It may still be starting.");
  }
}

type EngineModel = { id: string; status: { value: string; failed?: boolean } };

export async function engineModels(reload = false): Promise<EngineModel[]> {
  const res = await engine(`/models${reload ? "?reload=1" : ""}`, { signal: AbortSignal.timeout(reload ? 30_000 : 4000) });
  if (!res.ok) throw new ApiError(502, `The model engine answered with an error (${res.status}).`);
  return ((await res.json()) as { data: EngineModel[] }).data;
}

/** Rewrites the model list and tells the engine. If it is offline it reads the file when it starts. */
export async function syncEngine(): Promise<void> {
  writePresets();
  await engineModels(true).catch(() => {});
}

export async function unloadModel(id: string): Promise<void> {
  await engine("/models/unload?wait=1", { method: "POST", body: JSON.stringify({ model: id }), signal: AbortSignal.timeout((STOP_SECONDS + 15) * 1000) }).catch(() => {});
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** When a chat model was last used, and what is loading or unloading in the background. See warm.ts. */
export const traffic = singleton("traffic", () => ({
  used: Date.now(),
  strangerNext: 0,
  /** The model chosen last, until it starts loading. */
  picked: null as string | null,
  warming: null as { id: string; abort: AbortController; done: Promise<void> } | null,
  freeing: null as Promise<void> | null,
}));

export const chatModelsInRam = async () => (await engineModels()).filter((m) => m.id !== EMBEDDER.id && ["loaded", "sleeping", "loading"].includes(m.status.value)).map((m) => m.id);

/** Gets a model ready for a question. Background loading and unloading give way first, so two of them never work against each other. */
export async function ensureLoaded(id: string, signal: AbortSignal, onLoading: () => void): Promise<void> {
  if (id !== EMBEDDER.id) {
    traffic.used = Date.now();
    if (traffic.warming || traffic.freeing) onLoading();
    // The engine goes on loading. If it is the right model, the wait below simply joins it.
    traffic.warming?.abort.abort();
    await Promise.all([traffic.warming?.done, traffic.freeing]);
    signal.throwIfAborted();
  }
  await loadModel(id, signal, onLoading);
}

/** Loads a model and waits until it can answer. Only one chat model stays in RAM, with the small search model beside it. */
export async function loadModel(id: string, signal: AbortSignal, onLoading: () => void): Promise<void> {
  if (id !== EMBEDDER.id)
    for (const other of await chatModelsInRam()) if (other !== id) {
      onLoading();
      await unloadModel(other);
    }
  signal.throwIfAborted();
  const state = async (reload = false) => (await engineModels(reload)).find((m) => m.id === id)?.status;
  let s = (await state()) ?? (await state(true));
  if (!s) throw new ApiError(502, "The model engine does not know this model yet. Try again in a few seconds.");
  if (s.value === "loaded" || s.value === "sleeping") return;
  onLoading();
  if (s.value !== "loading") {
    const res = await engine("/models/load", { method: "POST", body: JSON.stringify({ model: id }), signal });
    if (!res.ok) throw new ApiError(502, `The model could not be loaded: ${(await res.text()).slice(0, 200)}`);
  }
  // A big model on a slow disk can take minutes, so follow the engine's state and not a short timer.
  const started = Date.now();
  let sawLoading = s.value === "loading";
  while (Date.now() - started < 10 * 60 * 1000) {
    signal.throwIfAborted();
    s = await state();
    if (s?.value === "loaded" || s?.value === "sleeping") return;
    if (s?.value === "loading") sawLoading = true;
    // "failed" can be left over from an earlier try, so give the new one a moment to begin.
    else if (s?.failed && (sawLoading || Date.now() - started > 5000)) break;
    await sleep(400);
  }
  throw new ApiError(502, "The model failed to load. This usually means there is not enough free RAM. Try a smaller model or a smaller context size. If you added this model yourself, the engine may not support it.");
}
