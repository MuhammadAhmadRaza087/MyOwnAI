import { expect, test } from "vitest";
import { shorten, tokensOf } from "@/components/composer-parts";
import { languageOf, pieces, speakable } from "@/lib/speech";

test("Markdown is read as plain words, without code and links", () => {
  expect(speakable("## Title\n\nSome **bold** and `code` [link](https://x.y/z).\n\n```js\nlet a = 1;\n```\n\n- one\n- two")).toBe("Title\nSome bold and code link.\none\ntwo");
  expect(speakable("| a | b |\n|---|---|\n| 1 | 2 |")).toMatch(/a , b[\s\S]*1 , 2/);
  expect(speakable("before\n```py\nstill open")).toBe("before");
});

test("text is cut into short sentences with nothing lost", () => {
  expect(pieces("Speed is 3.5 now. Good!\nیہ ٹھیک ہے۔ شکریہ")).toEqual(["Speed is 3.5 now.", "Good!", "یہ ٹھیک ہے۔", "شکریہ"]);
  const long = "word ".repeat(300).trim();
  expect(pieces(long).every((p) => p.length <= 220)).toBe(true);
  expect(pieces(long).join(" ")).toBe(long);
  expect(pieces("x".repeat(500)).join("")).toHaveLength(500);
  expect(["hello", "سلام", "नमस्ते"].map(languageOf)).toEqual(["en", "ur", "hi"]);
});

test("only files that are too long are shortened, and they say so", () => {
  const small = { name: "b", text: "y".repeat(90), tokens: 30 };
  const cut = shorten([{ name: "a", text: "x".repeat(9000), tokens: 3000 }, small, { name: "c", text: "z".repeat(6000), tokens: 2000 }], 1000);
  expect(tokensOf(cut)).toBeLessThanOrEqual(1000);
  expect(cut.map((f) => f.name)).toEqual(["a (first part)", "b", "c (first part)"]);
  expect(cut[1]).toBe(small);
  expect(cut[0].text.length).toBe(1380);
});
