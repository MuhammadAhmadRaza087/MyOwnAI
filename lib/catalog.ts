import { z } from "zod";
import bundled from "../models.json";
import { getConfig, updateConfig } from "./config";
import { CATALOG_URL, HF_ENDPOINT } from "./env";
import { ApiError } from "./errors";
import { fetchHead, readArchitecture, whyNot } from "./gguf";
import { singleton } from "./singleton";

const modelSchema = z.object({
  // The id becomes a file name and an engine section name, so keep it plain.
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}$/),
  name: z.string().min(1).max(120),
  category: z.string().min(1).max(60),
  default: z.boolean().optional(),
  description: z.string().max(400),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  revision: z.string().regex(/^[\w.-]+$/),
  file: z.string().regex(/^[\w./ -]+\.gguf$/i),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  minRamGb: z.number().positive(),
  recommendedRamGb: z.number().positive(),
  maxContext: z.number().int().positive(),
  thinking: z.enum(["toggle", "always", "none"]),
  license: z.string().max(80),
  licenseUrl: z.url({ protocol: /^https$/ }),
  licenseNote: z.string().max(200).optional(),
  sampling: z.record(z.string(), z.number()).optional(),
});
export const catalogSchema = z.object({ version: z.literal(1), models: z.array(modelSchema).min(1) });
export type CatalogModel = z.infer<typeof modelSchema>;

/** Turns text into numbers, so documents can be searched by meaning. It never writes answers and is not in the model list. */
export const EMBEDDER: CatalogModel = {
  id: "embeddinggemma-300m",
  name: "EmbeddingGemma 300M",
  category: "Search",
  description: "Finds the right part of your documents, also across languages.",
  repo: "ggml-org/embeddinggemma-300M-GGUF",
  revision: "0f741b5a6585bd53aeb15cd1372c56f2a0f65e12",
  file: "embeddinggemma-300M-Q8_0.gguf",
  sizeBytes: 333590944,
  sha256: "b5ce9d77a3fc4b3b39ccb5643c36777911cc4eb46a66962eadfa3f5f60490d63",
  minRamGb: 4,
  recommendedRamGb: 8,
  maxContext: 1024,
  thinking: "none",
  license: "Gemma Terms of Use",
  licenseUrl: "https://ai.google.dev/gemma/terms",
};

const base = catalogSchema.parse(bundled).models;
const REFRESH_MS = 6 * 60 * 60 * 1000;
const remote = singleton("catalog", () => ({ models: null as CatalogModel[] | null, at: 0 }));

/** Picks up new models from the project's online list. Any failure keeps the list we have. */
export async function refreshCatalog(now = Date.now()): Promise<void> {
  if (!CATALOG_URL || now - remote.at < REFRESH_MS) return;
  remote.at = now;
  try {
    const res = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    remote.models = catalogSchema.parse(await res.json()).models;
  } catch (e) {
    console.warn("Model list refresh failed, using the built-in list:", (e as Error).message);
  }
}

/** Online list first, then built-in models it lacks (one may already be installed), then the owner's own. */
export function allModels(): (CatalogModel & { custom: boolean })[] {
  const seen = new Map<string, CatalogModel & { custom: boolean }>();
  for (const m of [...(remote.models ?? []), ...base]) if (!seen.has(m.id)) seen.set(m.id, { ...m, custom: false });
  for (const m of getConfig().customModels) if (!seen.has(m.id)) seen.set(m.id, { ...m, custom: true });
  return [...seen.values()];
}

export function findModel(id: string) {
  const m = allModels().find((x) => x.id === id);
  if (!m) throw new ApiError(404, "Unknown model.");
  return m;
}

/** Everything that can be downloaded: chat models and the search model. */
export const findDownload = (id: string): CatalogModel => (id === EMBEDDER.id ? EMBEDDER : findModel(id));

export const downloadUrl = (m: Pick<CatalogModel, "repo" | "revision" | "file">) =>
  `${HF_ENDPOINT}/${m.repo}/resolve/${m.revision}/${m.file.split("/").map(encodeURIComponent).join("/")}`;

export function parseHfUrl(text: string): { repo: string; revision: string; file: string } {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    throw new ApiError(400, "Paste the full link to a .gguf file on Hugging Face.");
  }
  let parts: string[];
  try {
    parts = u.pathname.slice(1).split("/").map(decodeURIComponent);
  } catch {
    throw new ApiError(400, "This link is damaged. Copy it again from the file's page on Hugging Face.");
  }
  const [owner, name, kind, revision, ...rest] = parts;
  const file = rest.join("/");
  if (u.protocol !== "https:" || !["huggingface.co", "www.huggingface.co", "hf.co"].includes(u.hostname)) throw new ApiError(400, "Only https://huggingface.co links work here.");
  if (!["blob", "resolve"].includes(kind) || !/\.gguf$/i.test(file) || rest.includes("..")) throw new ApiError(400, "Open the .gguf file on Hugging Face and copy that page's link.");
  if (/-\d{5}-of-\d{5}\.gguf$/i.test(file)) throw new ApiError(400, "This model is split into several files. Pick a single-file version.");
  if (/mmproj/i.test(file)) throw new ApiError(400, "This file is a vision add-on, not a chat model.");
  return { repo: `${owner}/${name}`, revision, file };
}

/** Looks the file up on Hugging Face, checks that the engine can run it, then adds it to the owner's list. */
export async function addCustomModel(url: string): Promise<CatalogModel> {
  const { repo, revision, file } = parseHfUrl(url);
  const res = await fetch(`${HF_ENDPOINT}/api/models/${repo}/revision/${encodeURIComponent(revision)}?blobs=true`, { signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new ApiError(400, "That model was not found, or it needs a Hugging Face login.");
  if (!res.ok) throw new ApiError(502, `Hugging Face answered with an error (${res.status}).`);
  const info = (await res.json()) as {
    sha: string;
    cardData?: { license?: string | string[] };
    gguf?: { architecture?: string; context_length?: number; chat_template?: string };
    siblings: { rfilename: string; size?: number; lfs?: { sha256?: string } }[];
  };
  const found = info.siblings.find((s) => s.rfilename === file);
  if (!found?.size || !found.lfs?.sha256) throw new ApiError(400, "That file was not found in the model's repository.");
  // The file itself knows best. The repository page describes only one of its files.
  const type = readArchitecture(await fetchHead(downloadUrl({ repo, revision: info.sha, file }))) ?? info.gguf?.architecture ?? null;
  const problem = whyNot(type);
  if (problem) throw new ApiError(400, problem);
  const gb = found.size / 1024 ** 3;
  const template = info.gguf?.chat_template ?? "";
  const stem = file.split("/").pop()!.replace(/\.gguf$/i, "");
  if (allModels().some((m) => m.repo === repo && m.file === file)) throw new ApiError(409, "This model is already in your list.");
  const idOf = (text: string) => `custom-${text.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`.slice(0, 80);
  // Different people publish files with the same name, so a second one also carries its owner's.
  const owner = repo.split("/")[0];
  const taken = allModels().some((m) => m.id === idOf(stem));
  const model = modelSchema.parse({
    id: idOf(taken ? `${owner}-${stem}` : stem),
    name: (taken ? `${stem} (${owner})` : stem).slice(0, 120),
    category: "Your models",
    description: `Added by you from ${repo}.`,
    repo,
    revision: info.sha,
    file,
    sizeBytes: found.size,
    sha256: found.lfs.sha256,
    minRamGb: Math.ceil(gb * 1.2 + 2.5),
    recommendedRamGb: Math.ceil(gb * 2 + 3),
    maxContext: info.gguf?.context_length ?? 8192,
    thinking: template.includes("enable_thinking") ? "toggle" : /<think>/.test(template) ? "always" : "none",
    license: ([info.cardData?.license ?? []].flat().join(", ") || "See model page").slice(0, 80),
    licenseUrl: `https://huggingface.co/${repo}`,
  });
  if (allModels().some((m) => m.id === model.id)) throw new ApiError(409, "This model is already in your list.");
  updateConfig((c) => void c.customModels.push(model));
  return model;
}
