import fs from "node:fs";
import os from "node:os";
import { allModels, EMBEDDER, findModel, refreshCatalog } from "./catalog";
import { getConfig } from "./config";
import { cancelDownload, downloadView, forgetModel, startDownload } from "./downloads";
import { engineModels, isInstalled, modelPath, syncEngine, traffic, unloadModel, writePresets } from "./engine";
import { ApiError } from "./errors";
import { fileRoom } from "./files";
import { assertIdle } from "./generation";
import { fitFor, freeDisk, totalRam } from "./system";
import type { ModelView, SystemView } from "./types";

export async function modelsAndSystem(): Promise<{ models: ModelView[]; system: SystemView; active: string | null }> {
  void refreshCatalog();
  const engineList = await engineModels().catch(() => null);
  const loadedModel = engineList?.find((m) => m.id !== EMBEDDER.id && (m.status.value === "loaded" || m.status.value === "sleeping"))?.id ?? null;
  const loading = traffic.warming?.id ?? engineList?.find((m) => m.id !== EMBEDDER.id && m.status.value === "loading")?.id ?? null;
  const ramTotal = totalRam();
  const { speeds, readSpeeds, settings } = getConfig();
  const models = allModels().map((m): ModelView => ({
    id: m.id,
    name: m.name,
    category: m.category,
    description: m.description,
    sizeBytes: m.sizeBytes,
    minRamGb: m.minRamGb,
    recommendedRamGb: m.recommendedRamGb,
    thinking: m.thinking,
    license: m.license,
    licenseUrl: m.licenseUrl,
    licenseNote: m.licenseNote,
    isDefault: !!m.default,
    custom: m.custom,
    fit: fitFor(ramTotal, m.minRamGb, m.recommendedRamGb),
    installed: isInstalled(m.id),
    loaded: loadedModel === m.id,
    tps: speeds[m.id] ?? null,
    readTps: readSpeeds[m.id] ?? null,
    fileRoom: fileRoom(Math.min(settings.contextSize, m.maxContext)),
    download: downloadView(m),
  }));
  return {
    models,
    active: activeModel(),
    system: { ramTotal, ramFree: Math.min(os.freemem(), ramTotal), diskFree: freeDisk(), cpus: os.availableParallelism(), engineOnline: !!engineList, loadedModel, loadingModel: loading === loadedModel ? null : loading },
  };
}

/** The owner's pick if it is still installed, else the default model, else any installed one. */
export function activeModel(): string | null {
  const picked = getConfig().settings.activeModel;
  if (picked && isInstalled(picked)) return picked;
  const installed = allModels().filter((m) => isInstalled(m.id));
  return (installed.find((m) => m.default) ?? installed[0])?.id ?? null;
}

export async function deleteModel(id: string): Promise<void> {
  const model = findModel(id);
  assertIdle();
  await cancelDownload(id);
  if (traffic.picked === id) traffic.picked = null;
  if (traffic.warming?.id === id) {
    traffic.warming.abort.abort();
    await traffic.warming.done;
  }
  if (isInstalled(id)) {
    await unloadModel(id);
    try {
      fs.rmSync(modelPath(id), { force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      throw new ApiError(409, "The model file is still in use. Try again in a few seconds.");
    }
  }
  forgetModel(model.id);
  await syncEngine();
}

/** Runs once when the server starts. */
export function bootModels(): void {
  writePresets();
  const auto = process.env.AUTO_DOWNLOAD_MODEL;
  if (auto && !allModels().some((m) => isInstalled(m.id))) {
    try {
      startDownload(auto);
      console.log(`Downloading ${auto} in the background.`);
    } catch (e) {
      console.error(`Could not start the download of ${auto}:`, (e as Error).message);
    }
  }
}
