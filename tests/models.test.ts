import { expect, test } from "vitest";
import { allModels, downloadUrl, parseHfUrl } from "@/lib/catalog";
import { presetText } from "@/lib/engine";
import { fitFor } from "@/lib/system";

const GB = 1024 ** 3;

test("the built-in list is valid, unique and has one default", () => {
  const all = allModels();
  expect(all.length).toBeGreaterThanOrEqual(9);
  expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
  expect(all.filter((m) => m.default)).toHaveLength(1);
  for (const m of all) expect(m.minRamGb).toBeLessThan(m.recommendedRamGb);
});

test("RAM badges treat a 12 GB machine that reports 11.6 GB as 12 GB", () => {
  expect(fitFor(11.6 * GB, 8, 12)).toBe("best");
  expect(fitFor(11.6 * GB, 10, 16)).toBe("tight");
  expect(fitFor(7.7 * GB, 10, 16)).toBe("low");
});

test("Hugging Face links", () => {
  const want = { repo: "a/b-GGUF", revision: "main", file: "x-Q4_K_M.gguf" };
  expect(parseHfUrl("https://huggingface.co/a/b-GGUF/blob/main/x-Q4_K_M.gguf")).toEqual(want);
  expect(parseHfUrl(" https://huggingface.co/a/b-GGUF/resolve/main/x-Q4_K_M.gguf?download=true ")).toEqual(want);
  for (const bad of [
    "nonsense",
    "http://huggingface.co/a/b/blob/main/x.gguf",
    "https://huggingface.co.evil.com/a/b/blob/main/x.gguf",
    "https://huggingface.co/a/b",
    "https://huggingface.co/a/b/blob/main/x.safetensors",
    "https://huggingface.co/a/b/blob/main/%2e%2e/x.gguf",
    "https://huggingface.co/a/b/blob/main/x-00001-of-00003.gguf",
    "https://huggingface.co/a/b/blob/main/mmproj-F16.gguf",
  ])
    expect(() => parseHfUrl(bad), bad).toThrow();
});

test("downloads are pinned to an exact revision", () => {
  expect(downloadUrl({ repo: "a/b", revision: "abc", file: "dir/my file.gguf" })).toBe("https://huggingface.co/a/b/resolve/abc/dir/my%20file.gguf");
});

test("engine presets cap the context at what the model supports", () => {
  const text = presetText([{ id: "small", maxContext: 4096 }, { id: "big", maxContext: 100_000 }], 8192, "C:\\m");
  expect(text).toContain("[small]\nmodel = C:/m/small.gguf\nctx-size = 4096");
  expect(text).toContain("[big]\nmodel = C:/m/big.gguf\nctx-size = 8192");
});
