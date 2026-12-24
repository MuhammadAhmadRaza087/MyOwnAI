import { EMBEDDER } from "./catalog";
import { getConfig } from "./config";
import { chatModelsInRam, isInstalled, loadModel, traffic, unloadModel } from "./engine";
import { isBusy } from "./generation";

/** Loads the model before it is needed, and gives its RAM back when nobody has used it for a while. */

const LOAD_LIMIT_MS = 10 * 60 * 1000;
/** Before sign-in anyone can ask, so a model that does not fit must not be tried again and again. */
const STRANGER_WAIT_MS = 60_000;

/**
 * Starts loading a model in the background. A question that arrives meanwhile takes over.
 * Someone who has not signed in can only fill empty RAM, never replace the model that is in use.
 */
export function warmUp(id: string | null, signedIn: boolean, now = Date.now()): void {
  if (!id || id === EMBEDDER.id || !isInstalled(id) || isBusy() || traffic.warming) return;
  if (!signedIn) {
    if (now < traffic.strangerNext) return;
    traffic.strangerNext = now + STRANGER_WAIT_MS;
  }
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(LOAD_LIMIT_MS)]);
  const load = async () => {
    await traffic.freeing;
    if (!signedIn && (await chatModelsInRam()).length) return;
    signal.throwIfAborted();
    traffic.used = Date.now();
    await loadModel(id, signal, () => {});
    traffic.used = Date.now();
  };
  const done = load()
    // Only a head start: if it fails, the question itself reports the problem.
    .catch((e) => void (abort.signal.aborted || console.error("Loading the model early failed:", (e as Error).message)))
    .finally(() => void (traffic.warming = null));
  traffic.warming = { id, abort, done };
}

/** Starts loading the model the owner has just chosen. A running answer finishes first, and the latest choice wins. */
export async function switchModel(id: string): Promise<void> {
  traffic.picked = id;
  while (isBusy() || (traffic.warming && traffic.warming.id !== id)) {
    if (isBusy()) await new Promise((r) => setTimeout(r, 300).unref());
    else {
      traffic.warming!.abort.abort();
      await traffic.warming!.done;
    }
    if (traffic.picked !== id) return;
  }
  traffic.picked = null;
  warmUp(id, true);
}

/** Unloads the chat model after the chosen idle time. The search model has its own timer in the engine. */
export async function freeIdleModel(now = Date.now()): Promise<void> {
  const minutes = getConfig().settings.unloadAfter;
  if (isBusy()) traffic.used = now;
  if (!minutes || traffic.warming || traffic.freeing || now - traffic.used < minutes * 60_000) return;
  const before = traffic.used;
  const free = async () => {
    // A question that came in since then has changed the time, and keeps the model.
    for (const id of await chatModelsInRam()) if (traffic.used === before) await unloadModel(id);
  };
  // An engine that is offline has nothing loaded.
  traffic.freeing = free()
    .catch(() => {})
    .finally(() => void (traffic.freeing = null));
  await traffic.freeing;
}

export function startIdleTimer(): void {
  setInterval(() => void freeIdleModel(), 30_000).unref();
}
