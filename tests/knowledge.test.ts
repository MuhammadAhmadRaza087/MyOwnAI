import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Message } from "@/lib/types";

/** Stands in for the engine: "meaning" is which of a few topics a text mentions, in English or Roman Urdu. */
const TOPICS = [/refund|money back|paisay/i, /holiday|leave|chutti/i, /router|wifi/i];
const loaded = new Set(["embeddinggemma-300m"]);
let failing = false;
const asked: string[][] = [];
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  if (req.url!.startsWith("/models/unload")) loaded.delete(JSON.parse(body).model);
  if (req.url === "/models/load") loaded.add(JSON.parse(body).model);
  if (req.url!.startsWith("/models")) return res.end(JSON.stringify({ data: ["embeddinggemma-300m", "chat-a", "chat-b"].map((id) => ({ id, status: { value: loaded.has(id) ? "loaded" : "unloaded" } })) }));
  const { input } = JSON.parse(body) as { input: string[] };
  asked.push(input);
  if (failing) return res.writeHead(500).end("{}");
  res.end(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: [...TOPICS.map((r) => (r.test(t) ? 1 : 0)), 0.1, ...Array(764).fill(0)] })).reverse() }));
});

let k: typeof import("@/lib/knowledge");
const bytes = (s: string) => new TextEncoder().encode(s);
const signal = AbortSignal.timeout(20_000);
const embedder = () => path.join(process.env.DATA_DIR!, "models", "embeddinggemma-300m.gguf");
const indexed = () => expect.poll(() => k.knowledgeView().left, { timeout: 8000 }).toBe(0);

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ENGINE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  k = await import("@/lib/knowledge");
});
afterAll(() => {
  k.closeKnowledge();
  server.close();
});

test("pieces stay small, end at sentences and lose nothing", async () => {
  const { estimateTokens } = await import("@/lib/generation");
  const text = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} talks about version 3.${i} of the plan.`).join(" ");
  const cut = k.pieces(text);
  expect(cut.length).toBeGreaterThan(3);
  for (const p of cut) {
    expect(estimateTokens(p)).toBeLessThanOrEqual(230);
    expect(p).toMatch(/^Sentence[\s\S]*plan\.$/);
  }
  for (let i = 0; i < 80; i++) expect(cut.some((p) => p.includes(`number ${i} talks`))).toBe(true);
  expect(k.pieces("x".repeat(5000)).join("")).toHaveLength(5000);
  expect(k.pieces("یہ ایک جملہ ہے۔ یہ دوسرا ہے۔")).toEqual(["یہ ایک جملہ ہے۔ یہ دوسرا ہے۔"]);
  expect(k.pieces("  \n ")).toEqual([]);
});

test("without the search model, words find the right piece of the right base only", async () => {
  const a = k.createBase("Shop").id;
  const b = k.createBase("Other").id;
  await k.addDoc(a, "refunds.txt", bytes("Refund requests are accepted for 14 days."));
  await k.addDoc(a, "router.txt", bytes("Hold the router button for ten seconds."));
  await k.addDoc(b, "refunds.txt", bytes("Refund: never."));
  expect((await k.searchBase(a, [{ text: 'refund "OR* (kitne) days NEAR?', weight: 1 }], 500, new Set(), signal)).map((s) => s.text)).toEqual(["Refund requests are accepted for 14 days."]);
  expect(await k.searchBase(a, [{ text: "؟؟ !!", weight: 1 }], 500, new Set(), signal)).toEqual([]);
  expect(asked).toHaveLength(0);

  // The same name replaces the file, and the old words are gone from the search.
  await k.addDoc(a, "refunds.txt", bytes("Returns work for 30 days."));
  expect(k.listBases()[0].docs.map((d) => d.name)).toEqual(["refunds.txt", "router.txt"]);
  expect(await k.searchBase(a, [{ text: "refund", weight: 1 }], 500, new Set(), signal)).toEqual([]);
  k.deleteBase(b);
  expect(k.listBases().map((x) => x.name)).toEqual(["Shop"]);
  await expect(k.addDoc(b, "x.txt", bytes("x"))).rejects.toThrow(/does not exist/);
  k.deleteBase(a);
});

test("with the search model, meaning finds what shares no word, and one engine failure is survived", async () => {
  const id = k.createBase("Handbook").id;
  await k.addDoc(id, "a.txt", bytes("You get your money back within five days."));
  await k.addDoc(id, "b.txt", bytes("Annual leave is 20 days."));
  expect(k.knowledgeView()).toMatchObject({ left: 2, model: { installed: false } });
  fs.mkdirSync(path.dirname(embedder()), { recursive: true });
  fs.writeFileSync(embedder(), "");
  await indexed();
  expect(asked.flat()).toContain("title: b.txt | text: Annual leave is 20 days.");
  expect((await k.searchBase(id, [{ text: "chutti kitni milti hai", weight: 1 }], 500, new Set(), signal))[0].doc).toBe("b.txt");
  const [first] = await k.searchBase(id, [{ text: "paisay kab milenge", weight: 1 }], 1, new Set(), signal);
  expect(first.doc).toBe("a.txt");
  // Something the chat already has is not sent again.
  expect((await k.searchBase(id, [{ text: "paisay kab milenge", weight: 1 }], 500, new Set([first.id]), signal)).map((s) => s.doc)).toEqual(["b.txt"]);

  failing = true;
  expect((await k.searchBase(id, [{ text: "annual", weight: 1 }], 500, new Set(), signal)).map((s) => s.doc)).toEqual(["b.txt"]);
  await k.addDoc(id, "c.txt", bytes("Router reset."));
  await expect.poll(() => k.knowledgeView().error, { timeout: 5000 }).toMatch(/500/);
  failing = false;
  await k.addDoc(id, "d.txt", bytes("Wifi password."));
  await indexed();
  expect(k.knowledgeView().error).toBeNull();
});

test("only Latin text without English words is translated for the search", () => {
  expect(["saal me kitni chuttiyan milti hain?", "password bhool gaya to kya karun"].map(k.needsEnglish)).toEqual([true, true]);
  expect(["What is the refund time?", "سالانہ کتنی چھٹیاں؟", "Docker کیسے install کریں", "123?"].map(k.needsEnglish)).toEqual([false, false, false, false]);
});

test("words that are everywhere do not decide a search", async () => {
  const id = k.createBase("Noise").id;
  await k.addDoc(id, "noise.txt", bytes(Array.from({ length: 30 }, (_, i) => `The form for the office of the unit ${i}. ${"The the the. ".repeat(60)}`).join("\n")));
  await k.addDoc(id, "z.txt", bytes("Parking needs a sticker."));
  expect((await k.searchBase(id, [{ text: "the the parking for the sticker", weight: 1 }], 50, new Set(), signal))[0].doc).toBe("z.txt");
  k.deleteBase(id);
});

test("passages are put before the question, and an empty search says so", async () => {
  const { promptText } = await import("@/lib/generation");
  const q: Message = { id: "1", chatId: "a", role: "user", content: "How long?", reasoning: "", model: null, status: "done", tokens: null, tps: null, createdAt: 1 };
  expect(promptText(q)).toBe("How long?");
  expect(promptText(q, [{ id: 1, doc: "a.pdf", page: 3, text: "14 days." }])).toMatch(/--- a\.pdf, page 3\n14 days\.[\s\S]*Question: How long\?$/);
  expect(promptText(q, [])).toMatch(/Nothing new was found[\s\S]*Question: How long\?$/);
});

test("the engine is told about the search model, and it is not offered for chatting", async () => {
  const { writePresets } = await import("@/lib/engine");
  const { allModels, findModel } = await import("@/lib/catalog");
  writePresets();
  expect(fs.readFileSync(path.join(process.env.DATA_DIR!, "models", "presets.ini"), "utf8")).toMatch(/\[embeddinggemma-300m\][\s\S]*embeddings = true/);
  expect(allModels().some((m) => m.id === "embeddinggemma-300m")).toBe(false);
  expect(() => findModel("embeddinggemma-300m")).toThrow(/Unknown/);
});

test("only one chat model stays in RAM, and the search model does not push it out", async () => {
  const { ensureLoaded } = await import("@/lib/engine");
  await ensureLoaded("chat-a", signal, () => {});
  await ensureLoaded("chat-b", signal, () => {});
  expect([...loaded].sort()).toEqual(["chat-b", "embeddinggemma-300m"]);
  await ensureLoaded("embeddinggemma-300m", signal, () => {});
  expect(loaded.has("chat-b")).toBe(true);
});
