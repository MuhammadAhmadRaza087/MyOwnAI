import { ApiError } from "./errors";
import { estimateTokens } from "./generation";
import type { ChatFile } from "./types";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Half of the context, so the question, the answer and a follow-up still fit. */
export const fileRoom = (context: number) => Math.floor(context * 0.5);

const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

type Page = { page: number | null; text: string };

async function pdfPages(bytes: Uint8Array): Promise<Page[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  let pages: string[];
  try {
    const pdf = await getDocumentProxy(bytes);
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch (e) {
    throw new ApiError(400, /password/i.test(String(e)) ? "This PDF is locked with a password." : "This PDF could not be read. It may be damaged.");
  }
  const found = pages.map((p, i) => ({ page: i + 1, text: tidy(p) })).filter((p) => p.text);
  if (!found.length) throw new ApiError(400, "This PDF has no text in it. It is probably a scan or pictures.");
  return found;
}

function plainText(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  try {
    const text = new TextDecoder(utf16 ?? "utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\u0000")) return text;
  } catch {
    // Not text. Explained below.
  }
  throw new ApiError(400, "Only PDF, text and code files can be read.");
}

const tidy = (s: string) => s.replace(/\r\n?/g, "\n").replaceAll("\u0000", "").trim();
export const cleanName = (name: string) => name.replace(/[\u0000-\u001f[\]]+/g, " ").trim().slice(0, 120) || "file";

/** Goes by what is in the file, not by its name. */
export async function readPages(bytes: Uint8Array): Promise<Page[]> {
  if (isPdf(bytes)) return pdfPages(bytes);
  const text = tidy(plainText(bytes));
  if (!text) throw new ApiError(400, "This file is empty.");
  return [{ page: null, text }];
}

/** For a file attached to one message. Nothing is kept on the server. */
export async function readFile(name: string, bytes: Uint8Array): Promise<ChatFile> {
  const text = (await readPages(bytes)).map((p) => p.text).join("\n\n");
  return { name: cleanName(name), text, tokens: estimateTokens(text) };
}

/** Reads an uploaded file from a request body. */
export async function uploaded(req: Request): Promise<{ name: string; bytes: Uint8Array }> {
  const tooBig = () => new ApiError(413, `Files can be up to ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) throw tooBig();
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_FILE_BYTES) throw tooBig();
  return { name: cleanName(new URL(req.url).searchParams.get("name") ?? ""), bytes };
}
