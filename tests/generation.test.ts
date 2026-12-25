import { expect, test } from "vitest";
import { estimateTokens, sseData, trimTurns } from "@/lib/generation";

const turn = (role: "user" | "assistant", content: string) => ({ role, content });

test("old turns are dropped first, the system prompt and last message stay", () => {
  const long = "word ".repeat(400);
  const out = trimTurns("be nice", [turn("user", long), turn("assistant", long), turn("user", "last")], 100);
  expect(out).toEqual([{ role: "system", content: "be nice" }, turn("user", "last")]);
});

test("a long chat keeps the same start for several messages, so the engine can reuse what it read", () => {
  const all = Array.from({ length: 80 }, (_, i) => turn(i % 2 ? "assistant" : "user", `message ${i} ${"word ".repeat(40)}`));
  const starts: string[] = [];
  for (let n = 21; n <= 79; n += 2) {
    const out = trimTurns("", all.slice(0, n), 1200);
    expect(out.reduce((sum, t) => sum + estimateTokens(t.content), 0)).toBeLessThanOrEqual(1200);
    expect(out.at(-1)).toBe(all[n - 1]);
    expect(out[0].role).toBe("user");
    starts.push(out[0].content);
  }
  // 30 questions, but only a few of them need a full read.
  expect(new Set(starts).size).toBeLessThanOrEqual(10);
});

test("a trimmed conversation never opens with the assistant", () => {
  const long = "word ".repeat(400);
  const out = trimTurns("", [turn("user", long), turn("assistant", "short"), turn("user", "last")], 100);
  expect(out).toEqual([turn("user", "last")]);
});

test("an oversized last message is still sent, so the engine can report the true size", () => {
  expect(trimTurns("", [turn("user", "x".repeat(100_000))], 10)).toHaveLength(1);
});

test("Urdu counts more tokens per letter than English", () => {
  expect(estimateTokens("سلام دنیا کیسے ہو")).toBeGreaterThan(estimateTokens("hello world how r"));
});

test("stream parsing survives chunks cut anywhere, even inside a letter", async () => {
  const bytes = new TextEncoder().encode('data: {"a":"سلام"}\n\ndata: [DONE]\n\n');
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const b of bytes) c.enqueue(new Uint8Array([b]));
      c.close();
    },
  });
  const out: string[] = [];
  for await (const d of sseData(body)) out.push(d);
  expect(out).toEqual(['{"a":"سلام"}', "[DONE]"]);
});

test("a question asked after a stopped answer is joined to the one before", () => {
  const out = trimTurns("sys", [turn("user", "one"), turn("user", "two"), turn("assistant", "ok"), turn("user", "three")], 5000);
  expect(out).toEqual([{ role: "system", content: "sys" }, turn("user", "one\n\ntwo"), turn("assistant", "ok"), turn("user", "three")]);
});
