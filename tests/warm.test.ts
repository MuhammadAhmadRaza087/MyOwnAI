import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

/** An engine whose models take a moment to load and to stop, like the real one. */
const status = new Map([["embeddinggemma-300m", "loaded"], ["qwen3.5-4b", "unloaded"], ["qwen3.5-2b", "unloaded"]]);
const calls: string[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  if (req.method === "POST") {
    const { model } = JSON.parse(body) as { model: string };
    calls.push(`${req.url!.split("?")[0].split("/").pop()} ${model}`);
    if (req.url!.startsWith("/models/unload")) {
      await wait(150);
      status.set(model, "unloaded");
    } else {
      status.set(model, "loading");
      setTimeout(() => status.get(model) === "loading" && status.set(model, "loaded"), 300);
    }
  }
  res.end(JSON.stringify({ data: [...status].map(([id, value]) => ({ id, status: { value } })) }));
});
const inRam = () => [...status].filter(([, v]) => v === "loaded").map(([id]) => id);

let e: typeof import("@/lib/engine");
let w: typeof import("@/lib/warm");
const MIN = 60_000;
const signal = AbortSignal.timeout(20_000);

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ENGINE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  e = await import("@/lib/engine");
  w = await import("@/lib/warm");
  fs.mkdirSync(path.join(process.env.DATA_DIR!, "models"), { recursive: true });
  for (const id of ["qwen3.5-4b", "qwen3.5-2b"]) fs.writeFileSync(e.modelPath(id), "x");
});
beforeEach(() => {
  status.set("qwen3.5-4b", "unloaded").set("qwen3.5-2b", "unloaded");
  calls.length = 0;
  e.traffic.strangerNext = 0;
});
afterAll(() => void server.close());

test("typing the password loads the model, but never replaces one or retries in a hurry", async () => {
  w.warmUp("qwen3.5-4b", false);
  w.warmUp("qwen3.5-4b", false);
  await e.traffic.warming?.done;
  expect(inRam()).toContain("qwen3.5-4b");
  expect(calls).toEqual(["load qwen3.5-4b"]);

  w.warmUp("qwen3.5-2b", false);
  expect(e.traffic.warming).toBeNull();
  w.warmUp("qwen3.5-2b", false, Date.now() + 2 * MIN);
  await e.traffic.warming?.done;
  expect(calls).toEqual(["load qwen3.5-4b"]);

  w.warmUp("not-installed", true);
  expect(e.traffic.warming).toBeNull();
  w.warmUp("qwen3.5-2b", true);
  await e.traffic.warming?.done;
  expect(inRam()).toEqual(["embeddinggemma-300m", "qwen3.5-2b"]);
});

test("a question joins a load that has begun, and can still pick another model", async () => {
  w.warmUp("qwen3.5-4b", true);
  await expect.poll(() => status.get("qwen3.5-4b")).toBe("loading");
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  expect(calls).toEqual(["load qwen3.5-4b"]);
  expect(e.traffic.warming).toBeNull();

  status.set("qwen3.5-4b", "unloaded");
  w.warmUp("qwen3.5-4b", true);
  await e.ensureLoaded("qwen3.5-2b", signal, () => {});
  await wait(400);
  expect(inRam()).toEqual(["embeddinggemma-300m", "qwen3.5-2b"]);
});

test("choosing a model loads it at once, and the last of several quick choices wins", async () => {
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  calls.length = 0;
  await w.switchModel("qwen3.5-2b");
  expect(e.traffic.warming?.id).toBe("qwen3.5-2b");
  await expect.poll(() => status.get("qwen3.5-2b")).toBe("loading");
  await w.switchModel("qwen3.5-4b");
  await e.traffic.warming?.done;
  await wait(400);
  expect(calls).toEqual(["unload qwen3.5-4b", "load qwen3.5-2b", "unload qwen3.5-2b", "load qwen3.5-4b"]);
  expect(inRam()).toEqual(["embeddinggemma-300m", "qwen3.5-4b"]);
});

test("a choice made during an answer waits for that answer", async () => {
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  const { singleton } = await import("@/lib/singleton");
  const job = singleton("generation", () => ({ bench: false }));
  job.bench = true;
  calls.length = 0;
  const first = w.switchModel("not-this-one");
  const second = w.switchModel("qwen3.5-2b");
  await wait(500);
  expect(calls).toEqual([]);
  job.bench = false;
  await Promise.all([first, second]);
  await e.traffic.warming?.done;
  expect(inRam()).toEqual(["embeddinggemma-300m", "qwen3.5-2b"]);
});

test("an idle chat model is unloaded, the search model stays, and 0 means never", async () => {
  const { updateConfig } = await import("@/lib/config");
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  const used = e.traffic.used;
  await w.freeIdleModel(used + 14 * MIN);
  updateConfig((c) => void (c.settings.unloadAfter = 0));
  await w.freeIdleModel(used + 900 * MIN);
  expect(inRam()).toContain("qwen3.5-4b");
  updateConfig((c) => void (c.settings.unloadAfter = 15));
  await w.freeIdleModel(used + 16 * MIN);
  expect(inRam()).toEqual(["embeddinggemma-300m"]);
});

test("a question that arrives during the unload waits for it and loads the model again", async () => {
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  const freeing = w.freeIdleModel(e.traffic.used + 16 * MIN);
  await expect.poll(() => calls.at(-1)).toBe("unload qwen3.5-4b");
  await e.ensureLoaded("qwen3.5-4b", signal, () => {});
  await freeing;
  expect(calls).toEqual(["load qwen3.5-4b", "unload qwen3.5-4b", "load qwen3.5-4b"]);
  expect(inRam()).toContain("qwen3.5-4b");
});

test("a model deleted while it loads does not stay on the screen as loading", async () => {
  const { deleteModel } = await import("@/lib/models");
  w.warmUp("qwen3.5-2b", true);
  await wait(100);
  expect(e.traffic.warming?.id).toBe("qwen3.5-2b");
  await deleteModel("qwen3.5-2b");
  expect(e.traffic.warming).toBeNull();
  expect(e.isInstalled("qwen3.5-2b")).toBe(false);
});
