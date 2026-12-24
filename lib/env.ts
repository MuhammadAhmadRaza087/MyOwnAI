import path from "node:path";

const root = process.env.DATA_DIR || "data";

export const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ root);
export const MODELS_DIR = path.resolve(/*turbopackIgnore: true*/ process.env.MODELS_DIR || path.join(root, "models"));
/** The same folder as the model engine sees it. Differs only if the engine mounts it elsewhere. */
export const ENGINE_MODELS_DIR = process.env.ENGINE_MODELS_DIR || MODELS_DIR;
export const ENGINE_URL = (process.env.ENGINE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
export const HF_ENDPOINT = (process.env.HF_ENDPOINT || "https://huggingface.co").replace(/\/$/, "");
export const CATALOG_URL = process.env.MODELS_CATALOG_URL || "";
/** Names this app may be opened under, besides localhost and plain IP addresses. */
export const HOSTS = `${process.env.DOMAIN ?? ""},${process.env.ALLOWED_HOSTS ?? ""}`.toLowerCase().split(",").map((h) => h.trim()).filter(Boolean);
export const IN_DOCKER = process.env.IN_DOCKER === "1";
