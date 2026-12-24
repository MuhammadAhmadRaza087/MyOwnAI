import known from "./engine-models.json";
import { ApiError } from "./errors";

/** Checks that the engine can run a model file, from its first few kilobytes and before the download. */

const HEAD_BYTES = 64 * 1024;
/** Size of each GGUF value type. 8 is text and 9 is a list, which carry their own length. */
const SIZES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

/** The engine can open these, but they do not write chat answers: search, speech, picture parts and helper models. */
const NOT_CHAT =
  /^(clip|.*bert.*|gemma-embedding\d*|llama-embed|t5|t5encoder|cohere_asr.*|wavtokenizer-dec|qwen3tts|pockettts|moshi|zonos3|kokoro|tiny-voca|gemma4-assistant|eagle3|dflash|dream|llada|llada-moe|rnd1)$/;

/** Reads the kind of model, such as "qwen35". Null when it is not in this part of the file. */
export function readArchitecture(head: Uint8Array): string | null {
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.byteLength < 24 || v.getUint32(0, false) !== 0x47475546) throw new ApiError(400, "This is not a working GGUF file.");
  let at = 24;
  const long = () => Number(v.getBigUint64((at += 8) - 8, true));
  const text = () => {
    const n = long();
    if (at + n > head.byteLength) throw new RangeError();
    return new TextDecoder().decode(head.subarray(at, (at += n)));
  };
  const skip = (type: number) => {
    if (type === 8) {
      // Read first: `at += long()` would use the position from before the length.
      const n = long();
      at += n;
    } else if (type === 9) {
      const inner = v.getUint32((at += 4) - 4, true);
      const count = long();
      if (SIZES[inner]) at += SIZES[inner] * count;
      else for (let i = 0; i < count; i++) skip(inner);
    } else if (SIZES[type]) at += SIZES[type];
    else throw new RangeError();
  };
  try {
    for (let left = Number(v.getBigUint64(16, true)); left > 0; left--) {
      const key = text();
      const type = v.getUint32((at += 4) - 4, true);
      if (key === "general.architecture" && type === 8) return text();
      skip(type);
    }
  } catch (e) {
    // The rest lies beyond the part that was read.
    if (!(e instanceof RangeError)) throw e;
  }
  return null;
}

/** Only the start of the file, also from a server that ignores the range and sends everything. */
export async function fetchHead(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { range: `bytes=0-${HEAD_BYTES - 1}` }, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (res.status === 401 || res.status === 403) throw new ApiError(400, "This model needs a Hugging Face login, so it cannot be downloaded here. Look for a copy that is open to everyone.");
  if (!res.ok || !res.body) throw new ApiError(502, `Hugging Face answered with an error (${res.status}).`);
  const head = new Uint8Array(HEAD_BYTES);
  let n = 0;
  const reader = res.body.getReader();
  while (n < HEAD_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    const part = value.subarray(0, HEAD_BYTES - n);
    head.set(part, n);
    n += part.length;
  }
  await reader.cancel().catch(() => {});
  return head.subarray(0, n);
}

/** Why this kind of model cannot be used for chat here, or null. Someone who runs another engine version gets only the first check. */
export function whyNot(type: string | null, ownEngine = !!process.env.ENGINE_IMAGE): string | null {
  if (!type) return null;
  const name = type.slice(0, 40);
  if (NOT_CHAT.test(type)) return `This is not a chat model (its type is "${name}"). Pick one that is made for chat, often with "Instruct" or "it" in its name.`;
  if (!ownEngine && !known.types.includes(type)) return `The model engine cannot run this kind of model ("${name}"). It may be too new, or not a chat model. Nothing was downloaded. Pick another model, or try again after an update of MyOwnAI.`;
  return null;
}
