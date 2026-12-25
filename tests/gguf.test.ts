import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import known from "@/lib/engine-models.json";
import { fetchHead, readArchitecture, whyNot } from "@/lib/gguf";

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const entry = (key: string, type: number, value: Buffer) => Buffer.concat([str(key), u32(type), value]);
const gguf = (...kv: Buffer[]) => Buffer.concat([Buffer.from("GGUF"), u32(3), u64(1), u64(kv.length), ...kv]);
const arch = (name: string) => entry("general.architecture", 8, str(name));

const files: Record<string, Buffer> = {
  "good.gguf": gguf(arch("qwen35")),
  "new.gguf": gguf(arch("brandnew9")),
  "embed.gguf": gguf(arch("nomic-bert")),
  "broken.gguf": Buffer.from("<html>not a model, just some longer text</html>"),
};
let sent = 0;
const server = http.createServer((req, res) => {
  if (req.url!.startsWith("/api/models/")) return void res.end(JSON.stringify({ sha: "abc", gguf: { architecture: "llama", context_length: 4096 }, siblings: [...Object.keys(files), "locked.gguf"].map((rfilename) => ({ rfilename, size: 1000, lfs: { sha256: "a".repeat(64) } })) }));
  if (req.url === "/endless") {
    const more = () => { while (!res.destroyed && res.write(Buffer.alloc(16_384))) sent += 16_384; };
    res.on("drain", more);
    return more();
  }
  const f = files[req.url!.split("/").pop()!];
  res.writeHead(f ? 200 : 401).end(f);
});
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv("HF_ENDPOINT", base);
});
afterAll(() => { server.closeAllConnections(); server.close(); });

test("the kind of model is found behind other values, and a cut file is not a crash", () => {
  const list = Buffer.concat([u32(8), u64(2), str("a"), str("bb")]);
  const numbers = Buffer.concat([u32(4), u64(3), u32(1), u32(2), u32(3)]);
  const file = gguf(entry("general.name", 8, str("X")), entry("x.flag", 7, Buffer.from([1])), entry("x.list", 9, list), entry("x.numbers", 9, numbers), arch("gemma4"));
  expect(readArchitecture(file)).toBe("gemma4");
  for (let n = 24; n < file.length; n++) expect(readArchitecture(file.subarray(0, n))).toBeNull();
  expect(readArchitecture(gguf(entry("x", 8, u64(2 ** 60))))).toBeNull();
  expect(() => readArchitecture(files["broken.gguf"])).toThrow(/not a working GGUF/);
});

test("only the start of a file is read, even if the server sends all of it", async () => {
  expect((await fetchHead(`${base}/endless`)).length).toBe(65_536);
  expect(sent).toBeLessThan(20_000_000);
});

test("a model the engine cannot run is refused before it reaches the list", async () => {
  const { addCustomModel, allModels } = await import("@/lib/catalog");
  const add = (f: string) => addCustomModel(`https://huggingface.co/a/b/blob/main/${f}`);
  await expect(add("new.gguf")).rejects.toThrow(/cannot run this kind of model \("brandnew9"\)/);
  await expect(add("embed.gguf")).rejects.toThrow(/not a chat model/);
  await expect(add("broken.gguf")).rejects.toThrow(/not a working GGUF/);
  await expect(add("locked.gguf")).rejects.toThrow(/login/);
  expect(allModels().some((m) => m.custom)).toBe(false);
  expect((await add("good.gguf")).id).toBe("custom-good");
});

test("another engine version is trusted with new models, but not with ones that cannot chat", () => {
  expect(whyNot("brandnew9", true)).toBeNull();
  expect(whyNot("bert", true)).toMatch(/not a chat model/);
  for (const ok of ["llama", "qwen35", "gemma4", "lfm2moe", "pangu-embedded", "gpt-oss"]) expect(whyNot(ok, false), ok).toBeNull();
});

test("the list belongs to the engine version that is installed", () => {
  expect(fs.readFileSync("docker-compose.yml", "utf8")).toContain(`llama.cpp:server-${known.engine}}`);
});

test("the same file name from two people makes two models, and a damaged link is explained", async () => {
  const { addCustomModel, allModels } = await import("@/lib/catalog");
  const add = (owner: string) => addCustomModel(`https://huggingface.co/${owner}/twins/blob/main/good.gguf`);
  const [a, b] = [await add("first"), await add("Second")];
  expect(a.id).not.toBe(b.id);
  expect(b.name).toContain("Second");
  await expect(add("Second")).rejects.toThrow("already in your list");
  expect(allModels().filter((m) => m.repo.endsWith("/twins"))).toHaveLength(2);
  await expect(addCustomModel("https://huggingface.co/a/b/blob/main/100%.gguf")).rejects.toThrow("damaged");
});
