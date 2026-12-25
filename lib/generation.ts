import crypto from "node:crypto";
import { findModel } from "./catalog";
import { getConfig, updateConfig } from "./config";
import { getStore } from "./db";
import { engine, ensureLoaded, isInstalled } from "./engine";
import { ApiError, messageOf } from "./errors";
import { singleton } from "./singleton";
import { needsEnglish, searchBase, type Phrasing } from "./knowledge";
import type { AnswerLength, LiveState, Message, Phase, Source, StreamEvent } from "./types";

type Listener = (e: StreamEvent) => void;
type Job = LiveState & { sources?: Source[]; abort: AbortController; listeners: Set<Listener> };
type Timings = { prompt_n?: number; cache_n?: number; prompt_per_second?: number; predicted_n?: number; predicted_per_second?: number };
type Turn = { role: "system" | "user" | "assistant"; content: string };

/**
 * One answer at a time: small machines cannot run two. The answer belongs to the server,
 * not to the browser tab, so closing the page or losing the connection does not lose it.
 */
const state = singleton("generation", () => ({ job: null as Job | null, bench: false, failed: null as { chatId: string; error: string } | null }));

export const isBusy = () => !!state.job || state.bench;
export const liveChatId = () => state.job?.chatId ?? null;
/** Kept after a failure, because an answer can fail before the page has started listening. */
export const lastError = (chatId: string) => (state.failed?.chatId === chatId ? state.failed.error : null);

export function assertIdle(): void {
  if (state.job) throw new ApiError(409, "Another answer is still being written. Stop it or wait for it to finish.");
  if (state.bench) throw new ApiError(409, "A speed test is running. Try again in a moment.");
}

/** Rough on purpose. Latin text runs about 4 characters per token, other scripts closer to 2. */
export function estimateTokens(text: string): number {
  let wide = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x24f) wide++;
  return Math.ceil((text.length - wide) / 3.6 + wide / 1.8) + 6;
}

/** About four passages. More would help little and make a CPU read for much longer. */
const PASSAGE_TOKENS = 800;

const LENGTH_NOTE: Record<AnswerLength, string> = { short: "\n\n(Answer in at most three short sentences.)", normal: "", detailed: "\n\n(Answer in detail, step by step where it helps.)" };

/**
 * A question as the model sees it: files first, then the text, then the wanted length.
 * It is the same on every later turn, so the engine can reuse what it has read.
 */
export function promptText(m: Message, sources?: Source[]): string {
  if (m.role === "assistant") return m.content;
  const files = (m.extra?.files ?? []).map((f) => `[Start of file: ${f.name}]\n${f.text}\n[End of file: ${f.name}]\n\n`).join("");
  // Passages are saved with the answer they were found for, so an old question looks the same on every later turn.
  const passages = !sources
    ? ""
    : sources.length
      ? `[Passages from the user's documents]\n${sources.map((s) => `--- ${s.doc}${s.page ? `, page ${s.page}` : ""}\n${s.text}`).join("\n")}\n[End of passages]\n\nAnswer from these passages and the ones above. If the answer is not in them, say so.\n\nQuestion: `
      : "[Nothing new was found in the user's documents for this. If the passages above do not answer it either, say so first.]\n\nQuestion: ";
  return files + passages + m.content + LENGTH_NOTE[m.extra?.length ?? "normal"];
}

/**
 * Keeps the system prompt and the latest turns that fit. The last turn always stays.
 * Old turns go in big steps, not one per message: the engine must read everything again
 * whenever the start of the conversation changes, and that takes minutes on a CPU.
 */
export function trimTurns(system: string, turns: Turn[], budget: number): Turn[] {
  const head: Turn[] = system.trim() ? [{ role: "system", content: system }] : [];
  const room = budget - head.reduce((n, t) => n + estimateTokens(t.content), 0);
  const sizes = turns.map((t) => estimateTokens(t.content));
  const over = sizes.reduce((a, b) => a + b, 0) - room;
  const step = Math.max(1, room / 3);
  const drop = over > 0 ? Math.ceil(over / step) * step : 0;
  let start = 0;
  for (let gone = 0; gone < drop && start < turns.length - 1; start++) gone += sizes[start];
  // Several chat templates reject a conversation that opens with the assistant.
  while (start < turns.length - 1 && turns[start].role === "assistant") start++;
  // A question whose answer was stopped is followed by the next question. The same templates want strict turns, so join them.
  const kept: Turn[] = [];
  for (const t of turns.slice(start)) {
    const last = kept.at(-1);
    if (last?.role === t.role) kept[kept.length - 1] = { ...last, content: `${last.content}\n\n${t.content}` };
    else kept.push(t);
  }
  return [...head, ...kept];
}

/** Splits a server-sent-event stream into its data payloads. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
}

const view = (j: Job): LiveState => ({ id: j.id, chatId: j.chatId, model: j.model, phase: j.phase, progress: j.progress, content: j.content, reasoning: j.reasoning });

function emit(job: Job, e: StreamEvent) {
  for (const l of job.listeners) l(e);
}

/** Sends the answer so far, then every change. Returns null if this chat has nothing running. */
export function subscribe(chatId: string, listener: Listener): (() => void) | null {
  const job = state.job;
  if (job?.chatId !== chatId) return null;
  job.listeners.add(listener);
  listener({ t: "snapshot", live: view(job) });
  return () => void job.listeners.delete(listener);
}

export function stopGeneration(): void {
  state.job?.abort.abort();
}

export function startGeneration(chatId: string, modelId: string, thinking: boolean): void {
  assertIdle();
  const job: Job = {
    id: crypto.randomUUID(),
    chatId,
    model: modelId,
    phase: "loading",
    progress: null,
    content: "",
    reasoning: "",
    abort: new AbortController(),
    listeners: new Set(),
  };
  state.job = job;
  state.failed = null;
  void run(job, thinking);
}

async function run(job: Job, thinking: boolean): Promise<void> {
  let result: { status: Message["status"]; tokens: number | null; tps: number | null; promptTokens?: number } = { status: "stopped", tokens: null, tps: null };
  let error: string | null = null;
  try {
    result = await generate(job, thinking);
  } catch (e) {
    if (!job.abort.signal.aborted) {
      error = messageOf(e);
      console.error("Answer failed:", error);
    }
  }
  let message: Message | null = null;
  if (job.content.trim() || job.reasoning.trim()) {
    message = {
      id: job.id,
      chatId: job.chatId,
      role: "assistant",
      content: job.content.trim(),
      reasoning: job.reasoning.trim(),
      model: job.model,
      status: result.status,
      tokens: result.tokens,
      tps: result.tps,
      createdAt: Date.now(),
      ...(result.promptTokens || job.sources ? { extra: { ...(result.promptTokens ? { promptTokens: result.promptTokens } : {}), ...(job.sources ? { sources: job.sources } : {}) } } : {}),
    };
    try {
      const store = await getStore();
      await store.addMessage(message);
      await store.updateChat(job.chatId, { updatedAt: message.createdAt });
    } catch (e) {
      error = `The answer could not be saved: ${messageOf(e)}`;
    }
  }
  state.failed = error ? { chatId: job.chatId, error } : null;
  state.job = null;
  emit(job, error ? { t: "error", error, message } : { t: "done", message });
}

/** Has the chat model put a Roman Urdu question into English for the search. The answer itself still uses the owner's words. */
async function inEnglish(model: string, question: string, signal: AbortSignal): Promise<string | null> {
  await ensureLoaded(model, signal, () => {});
  const res = await engine("/v1/chat/completions", {
    method: "POST",
    signal,
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 60,
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        { role: "system", content: "You translate questions into English for a search engine. The input is often Urdu or Hindi in Latin letters. Reply with the English question only." },
        { role: "user", content: "mulazim ko tankhwah kab milti hai?" },
        { role: "assistant", content: "When do employees get their salary?" },
        { role: "user", content: question },
      ],
    }),
  });
  if (!res.ok) return null;
  return ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim() || null;
}

async function generate(job: Job, thinking: boolean) {
  const { signal } = job.abort;
  const setPhase = (phase: Phase, progress: number | null = null) => {
    if (job.phase === phase && job.progress === progress) return;
    job.phase = phase;
    job.progress = progress;
    emit(job, { t: "phase", phase, progress });
  };
  const { settings, personas } = getConfig();
  const store = await getStore();
  const chosen = (await store.getChat(job.chatId))?.persona;
  const persona = personas.find((p) => p.id === chosen)?.prompt ?? "";
  const system = [settings.systemPrompt.trim(), persona.trim()].filter(Boolean).join("\n\n");
  const model = findModel(job.model);
  const context = Math.min(settings.contextSize, model.maxContext);
  const all = await store.messages(job.chatId);
  const question = all.at(-1);
  if (question?.role === "user" && question.extra?.knowledge) {
    setPhase("searching");
    const before = all.slice(0, -1);
    const known = new Set(before.slice(-4).flatMap((m) => m.extra?.sources?.map((s) => s.id) ?? []));
    // "And how much is it?" means little alone, so a short question is searched together with the one before.
    const last = before.findLast((m) => m.role === "user");
    const phrasings: Phrasing[] = [{ text: question.content, weight: 1 }];
    if (last && question.content.split(/\s+/).length < 6) phrasings.push({ text: `${last.content.slice(0, 500)}\n${question.content}`, weight: 0.5 });
    if (needsEnglish(question.content) && question.content.length < 400 && model.thinking !== "always") {
      const english = await inEnglish(model.id, question.content, signal);
      if (english) phrasings.push({ text: english, weight: 1.5 });
    }
    job.sources = await searchBase(question.extra.knowledge, phrasings, Math.min(PASSAGE_TOKENS, Math.floor(context * 0.15)), known, signal);
  }
  const history = all.map((m, i): Turn => ({ role: m.role, content: m.content && promptText(m, m === question ? job.sources : m.role === "user" ? all[i + 1]?.extra?.sources : undefined) })).filter((t) => t.content);

  await ensureLoaded(model.id, signal, () => setPhase("loading"));
  setPhase("reading");

  // Leave room for the answer. Thinking needs more of it.
  let budget = Math.floor(context * (thinking || model.thinking === "always" ? 0.5 : 0.7));
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await engine("/v1/chat/completions", {
      method: "POST",
      signal,
      body: JSON.stringify({
        ...model.sampling,
        ...(settings.temperature === null ? {} : { temperature: settings.temperature }),
        model: model.id,
        messages: trimTurns(system, history, budget),
        stream: true,
        return_progress: true,
        ...(model.thinking === "toggle" ? { chat_template_kwargs: { enable_thinking: thinking } } : {}),
      }),
    });
    if (res.ok) break;
    const err = ((await res.json().catch(() => ({}))) as { error?: { type?: string; message?: string; n_prompt_tokens?: number; n_ctx?: number } }).error;
    if (err?.type !== "exceed_context_size_error") throw new ApiError(502, err?.message ?? `The model engine answered with an error (${res.status}).`);
    if (attempt >= 3) throw new ApiError(400, "Your message is too long for this model's context size. Shorten it, or raise the context size in Settings.");
    // The engine reports the true count, so scale the estimate by how far off it was.
    budget = Math.floor(budget * Math.min(0.8, ((err.n_ctx ?? context) * 0.7) / (err.n_prompt_tokens ?? context)));
  }

  let finish: string | null = null;
  let timings: Timings | null = null;
  for await (const data of sseData(res.body!)) {
    if (data === "[DONE]") break;
    const chunk = JSON.parse(data) as {
      error?: { message?: string };
      choices?: { finish_reason: string | null; delta: { content?: string | null; reasoning_content?: string | null } }[];
      prompt_progress?: { total: number; processed: number };
      timings?: Timings;
    };
    if (chunk.error) throw new ApiError(502, chunk.error.message ?? "The model engine stopped with an error.");
    if (chunk.timings) timings = chunk.timings;
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    if (delta?.reasoning_content) {
      setPhase("thinking");
      job.reasoning += delta.reasoning_content;
      emit(job, { t: "reasoning", v: delta.reasoning_content });
    }
    if (delta?.content) {
      setPhase("writing");
      job.content += delta.content;
      emit(job, { t: "content", v: delta.content });
    } else if (chunk.prompt_progress && job.phase === "reading") {
      setPhase("reading", chunk.prompt_progress.total ? chunk.prompt_progress.processed / chunk.prompt_progress.total : null);
    }
    if (choice?.finish_reason) finish = choice.finish_reason;
  }
  // The engine ends the stream cleanly even when it dies, so a missing reason means a cut-off answer.
  if (!finish) throw new ApiError(502, "The model engine stopped before the answer was finished. The machine may be out of RAM.");
  const tokens = timings?.predicted_n ?? null;
  const tps = timings?.predicted_per_second ? Math.round(timings.predicted_per_second * 10) / 10 : null;
  if (tps && tokens && tokens >= 20) recordSpeed(model.id, tps);
  // Short reads are dominated by overhead and would look too slow.
  if (timings?.prompt_per_second && (timings.prompt_n ?? 0) >= 200) {
    const speed = Math.round(timings.prompt_per_second);
    if (getConfig().readSpeeds[model.id] !== speed) updateConfig((c) => void (c.readSpeeds[model.id] = speed));
  }
  const promptTokens = (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0);
  return { status: finish === "length" ? ("length" as const) : ("done" as const), tokens, tps, promptTokens };
}

function recordSpeed(id: string, tps: number) {
  if (getConfig().speeds[id] !== tps) updateConfig((c) => void (c.speeds[id] = tps));
}

/** Writes a short fixed text and measures real speed on this machine. */
export async function benchmark(id: string): Promise<number> {
  const model = findModel(id);
  if (!isInstalled(id)) throw new ApiError(409, "Download this model first.");
  assertIdle();
  state.bench = true;
  try {
    const signal = AbortSignal.timeout(10 * 60 * 1000);
    await ensureLoaded(model.id, signal, () => {});
    const res = await engine("/completion", {
      method: "POST",
      signal,
      body: JSON.stringify({ model: model.id, prompt: "Write a long story about a lighthouse keeper.\n\n", n_predict: 64, ignore_eos: true, temperature: 0, cache_prompt: false }),
    });
    if (!res.ok) throw new ApiError(502, `The speed test failed (${res.status}).`);
    const t = ((await res.json()) as { timings: { predicted_per_second: number } }).timings;
    const tps = Math.round(t.predicted_per_second * 10) / 10;
    recordSpeed(id, tps);
    return tps;
  } finally {
    state.bench = false;
  }
}
