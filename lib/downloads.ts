import crypto from "node:crypto";
import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { downloadUrl, findDownload, type CatalogModel } from "./catalog";
import { updateConfig } from "./config";
import { MODELS_DIR } from "./env";
import { isInstalled, modelPath, syncEngine } from "./engine";
import { ApiError, messageOf } from "./errors";
import { singleton } from "./singleton";
import { freeDisk } from "./system";
import type { DownloadView } from "./types";

type Job = { model: CatalogModel; status: "queued" | "downloading" | "verifying" | "error"; received: number; error?: string; abort: AbortController; running?: Promise<void> };

const jobs = singleton("downloads", () => new Map<string, Job>());
const partPath = (id: string) => `${modelPath(id)}.part`;
const sizeOf = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
const RESERVE = 1024 ** 3;
const RETRIES = 5;

export function downloadView(m: CatalogModel): DownloadView | null {
  const j = jobs.get(m.id);
  if (j) return { status: j.status, received: j.received, total: m.sizeBytes, error: j.error };
  const part = sizeOf(partPath(m.id));
  return part > 0 ? { status: "paused", received: part, total: m.sizeBytes } : null;
}

export function startDownload(id: string): void {
  const model = findDownload(id);
  if (isInstalled(id)) throw new ApiError(409, "This model is already installed.");
  const old = jobs.get(id);
  if (old && old.status !== "error") return;
  // Count what other waiting downloads still need, not only this one.
  const pending = [...jobs.values()].filter((j) => j.status !== "error").reduce((n, j) => n + j.model.sizeBytes - j.received, 0);
  const have = sizeOf(partPath(id));
  const need = model.sizeBytes - have + pending + RESERVE;
  if (freeDisk() < need) throw new ApiError(507, `Not enough disk space. This needs ${(need / 1024 ** 3).toFixed(1)} GB free, including 1 GB kept in reserve.`);
  jobs.set(id, { model, status: "queued", received: have, abort: new AbortController() });
  void pump();
}

/** Stops a download and removes the partial file. */
export async function cancelDownload(id: string): Promise<void> {
  const j = jobs.get(id);
  j?.abort.abort();
  // Wait for the stream to let go of the file, or it could not be removed (and Windows would refuse).
  await j?.running?.catch(() => {});
  if (jobs.get(id) === j) jobs.delete(id);
  fs.rmSync(partPath(findDownload(id).id), { force: true });
}

async function pump(): Promise<void> {
  if ([...jobs.values()].some((j) => j.status === "downloading" || j.status === "verifying")) return;
  const next = [...jobs.entries()].find(([, j]) => j.status === "queued");
  if (!next) return;
  const [id, job] = next;
  job.status = "downloading";
  try {
    await (job.running = run(job));
    if (jobs.get(id) === job) jobs.delete(id);
  } catch (e) {
    if (!job.abort.signal.aborted) {
      job.status = "error";
      job.error = messageOf(e);
      console.error(`Download of ${id} failed:`, job.error);
    }
  }
  if (job.abort.signal.aborted && jobs.get(id) === job) jobs.delete(id);
  void pump();
}

async function run(job: Job): Promise<void> {
  const { model, abort } = job;
  const part = partPath(model.id);
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  for (let attempt = 0; ; attempt++) {
    const before = job.received;
    try {
      await fetchRest(job, part);
      break;
    } catch (e) {
      if (abort.signal.aborted || e instanceof ApiError) throw e;
      if (job.received > before) attempt = 0;
      if (attempt >= RETRIES) throw new Error(`The connection kept dropping (${messageOf(e)}). Press Resume to continue.`);
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 15_000)));
    }
  }
  job.status = "verifying";
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(part, { highWaterMark: 1 << 20 }), hash, { signal: abort.signal });
  if (hash.digest("hex") !== model.sha256) {
    fs.rmSync(part, { force: true });
    job.received = 0;
    throw new Error("The file did not match its checksum and was removed. Download it again.");
  }
  fs.renameSync(part, modelPath(model.id));
  await syncEngine();
}

async function fetchRest(job: Job, part: string): Promise<void> {
  const { model, abort } = job;
  let have = sizeOf(part);
  if (have > model.sizeBytes) {
    fs.rmSync(part);
    have = 0;
  }
  job.received = have;
  if (have === model.sizeBytes) return;
  const res = await fetch(downloadUrl(model), { signal: abort.signal, cache: "no-store", headers: have ? { range: `bytes=${have}-` } : {} });
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new ApiError(502, `Hugging Face refused this file (${res.status}).`);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const resumed = res.status === 206;
  if (!resumed) job.received = 0;
  // Cut a stalled connection so the retry loop can take over.
  let timer: NodeJS.Timeout | undefined;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      job.received += chunk.length;
      timer?.refresh();
      cb(null, chunk);
    },
  });
  timer = setTimeout(() => count.destroy(new Error("no data for 60 seconds")), 60_000);
  try {
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), count, fs.createWriteStream(part, { flags: resumed ? "a" : "w" }), { signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
  if (job.received < model.sizeBytes) throw new Error("connection closed early");
}

export function forgetModel(id: string): void {
  updateConfig((c) => {
    c.customModels = c.customModels.filter((m) => m.id !== id);
    delete c.speeds[id];
    if (c.settings.activeModel === id) c.settings.activeModel = null;
  });
}
