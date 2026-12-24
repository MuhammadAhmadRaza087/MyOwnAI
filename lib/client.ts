/** Browser-side helpers. */
import { chatToMarkdown, fileName } from "./export";
import type { Chat, ChatFile, Message } from "./types";

/** `file` is sent as it is, `body` as JSON. */
export async function call<T = unknown>(path: string, init: { method?: string; body?: unknown; file?: Blob; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined && !init.file ? "GET" : "POST"),
      headers: init.file ? { "content-type": "application/octet-stream" } : init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.file ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error("The app is not answering. Check that it is running.");
  }
  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    window.location.href = "/login";
    throw new Error("Please sign in.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Something went wrong (${res.status}).`);
  return data as T;
}

let warmed = { model: "", at: 0 };

/** Asks the server to load the model while the owner is still typing. Leave the model out before sign-in. */
export function warm(model?: string): void {
  if (warmed.model === (model ?? "") && Date.now() - warmed.at < 60_000) return;
  warmed = { model: model ?? "", at: Date.now() };
  void call("/api/warm", { body: { model } }).catch(() => {});
}

const MAX_MB = 20;

/** Sends a file for the server to read. By default the text comes back. */
export async function readUpload(f: File, signal?: AbortSignal, to = "/api/files"): Promise<ChatFile> {
  if (f.size > MAX_MB * 1024 * 1024) throw new Error(`${f.name} is too big. Files can be up to ${MAX_MB} MB.`);
  try {
    return await call<ChatFile>(`${to}?name=${encodeURIComponent(f.name)}`, { file: f, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(`${f.name}: ${(e as Error).message}`);
  }
}

/** Saves one chat as a Markdown file. */
export async function downloadChat(id: string, nameOf: (model: string | null) => string): Promise<void> {
  const { chat, messages } = await call<{ chat: Chat; messages: Message[] }>(`/api/chats/${id}`);
  const url = URL.createObjectURL(new Blob([chatToMarkdown(chat, messages, nameOf)], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(chat.title);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const gb = (bytes: number, digits = 1) => (bytes / 1024 ** 3).toFixed(digits);

/** The clipboard API needs HTTPS or localhost, so keep a fallback for plain http on a home network. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
