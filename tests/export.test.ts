import { expect, test } from "vitest";
import { chatToMarkdown, fileName } from "@/lib/export";
import type { Message } from "@/lib/types";

const m = (role: Message["role"], content: string, reasoning = ""): Message => ({ id: content, chatId: "c", role, content, reasoning, model: role === "user" ? null : "q", status: "done", tokens: null, tps: null, createdAt: 0 });

test("a chat becomes readable Markdown without the thinking", () => {
  const out = chatToMarkdown({ id: "c", title: "Hi\nthere", model: "q", pinned: false, folder: "", persona: null, createdAt: Date.UTC(2026, 11, 23), updatedAt: 0 }, [m("user", "سلام"), m("assistant", "```js\n1\n```", "secret notes"), m("assistant", "")], (id) => (id === "q" ? "Qwen" : ""));
  expect(out).toBe("# Hi there\n\n_2026-12-23, MyOwnAI_\n\n**You**\n\nسلام\n\n---\n\n**Qwen**\n\n```js\n1\n```\n");
});

test("file names work on every system", () => {
  expect(fileName('a/b: "c"?...')).toBe("a b c.md");
  expect(fileName("میرا سوال")).toBe("میرا سوال.md");
  expect(fileName("???")).toBe("chat.md");
});
