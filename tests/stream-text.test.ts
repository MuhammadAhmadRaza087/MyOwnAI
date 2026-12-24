import { describe, expect, it } from "vitest";
import { cut, fadeWords, Pacer, settle, splitBlocks, wholeWords } from "@/lib/stream-text";

describe("pacer", () => {
  it("turns bursts into steady typing and never overshoots", () => {
    const p = new Pacer();
    let total = 0;
    const shown: number[] = [];
    for (let ms = 0; ms < 6000; ms += 16) {
      if (ms % 160 < 16) total += 5; // one token at once, then nothing
      shown.push(p.step(total, 16));
      expect(shown.at(-1)).toBeLessThanOrEqual(total);
    }
    let longest = 0;
    let still = 0;
    for (let i = 130; i < shown.length; i++) {
      still = shown[i] === shown[i - 1] ? still + 16 : 0;
      longest = Math.max(longest, still);
      expect(shown[i] - shown[i - 1]).toBeLessThanOrEqual(2);
    }
    expect(longest).toBeLessThan(80);
  });

  it("finishes quickly at the end and shows a rejoined answer at once", () => {
    const p = new Pacer(500);
    expect(p.step(500, 16)).toBe(500);
    let ms = 0;
    while (p.step(560, 16, true) < 560) ms += 16;
    expect(ms).toBeLessThan(400);
  });

  it("stays close behind the model", () => {
    const p = new Pacer();
    let total = 0;
    for (let ms = 0; ms < 4000; ms += 16) {
      if (ms % 160 < 16) total += 5;
      p.step(total, 16);
    }
    expect(total - p.step(total, 16)).toBeLessThanOrEqual(12); // about two tokens
  });

  it("shows whole words only", () => {
    const text = "Hello wide world";
    expect([3, 5, 8, 10, 13, 16].map((n) => text.slice(0, wholeWords(text, n)))).toEqual(["", "Hello", "Hello ", "Hello wide", "Hello wide ", text]);
    expect(wholeWords("これは長い文章です", 4)).toBe(4);
    expect(wholeWords("x".repeat(80), 50)).toBe(50);
  });

  it("wraps words but not code or spaces", () => {
    const tree = { type: "root", children: [{ type: "element", tagName: "p", children: [{ type: "text", value: "a b" }, { type: "element", tagName: "code", children: [{ type: "text", value: "x y" }] }] }] };
    fadeWords()(tree);
    expect(tree.children[0].children.map((c) => ("tagName" in c ? c.tagName : "text"))).toEqual(["span", "text", "span", "code"]);
  });

  it("does not cut an emoji in half", () => expect(cut("a😀b", 2)).toBe("a"));
});

const SAMPLE = `Intro with **bold words**, *soft* and \`code\`.

## Heading

1. First

   \`\`\`js
   const a = 1;

   const b = 2;
   \`\`\`

2. Second

- item
  - nested **x**

| A | B |
|---|---|
| 1 | 2 |

**Note** a [link](https://example.com/x).

\`\`\`python
def f():

    return 1
\`\`\`

The end.`;

describe("streaming markdown", () => {
  it("never changes a finished block while text is added", () => {
    let before: string[] = [];
    for (let n = 1; n <= SAMPLE.length; n++) {
      const now = splitBlocks(SAMPLE.slice(0, n));
      expect(now.join("")).toBe(SAMPLE.slice(0, n));
      expect(now.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
      before = now;
    }
    expect(before.length).toBeGreaterThan(4);
  });

  it.each([
    ["some **bol", "some **bol**"],
    ["some **bold*", "some **bold**"],
    ["some **bold**", "some **bold**"],
    ["some **", "some "],
    ["use `npm", "use `npm`"],
    ["use `a*b` and", "use `a*b` and"],
    ["an *it", "an *it*"],
    ["* item", "* item"],
    ["2 * 3 is", "2 * 3 is"],
    ["text\n-", "text"],
    ["text\n1.", "text"],
    ["see [docs](https://exa", "see docs"],
    ["see [docs](https://a.b)", "see [docs](https://a.b)"],
    ["| A | B |\n|--", "| A | B |\n|---|---|"],
    ["| A | B", "| A | B|\n|---|---|"],
    ["| A | B |\n", "| A | B |\n|---|---|"],
    ["| A | B |\n|---|---|\n| **x", "| A | B |\n|---|---|\n| **x**"],
    ["* **Speed*", "* **Speed**"],
    ["para\n```ba", "para"],
    ["|", ""],
    ["| A | B |\n|---|---|\n| 1", "| A | B |\n|---|---|\n| 1"],
    ["```js\na ** b\n``", "```js\na ** b"],
    ["snake_case and __init", "snake_case and __init"],
  ])("settles %j", (from, to) => expect(settle(from)).toBe(to));
});
