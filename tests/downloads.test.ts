import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

/** Runs the real downloader against a small local server that can misbehave. */
const file = crypto.randomBytes(3_000_000);
let mode: "ok" | "drop-once" | "corrupt" | "slow" = "ok";
let ranges: (string | undefined)[] = [];
const server = http.createServer((req, res) => {
  ranges.push(req.headers.range);
  const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
  const body = mode === "corrupt" ? Buffer.alloc(file.length) : file;
  res.writeHead(from ? 206 : 200, { "content-length": body.length - from });
  if (mode === "drop-once") {
    mode = "ok";
    res.write(body.subarray(0, 1_000_000), () => setTimeout(() => res.destroy(), 100));
  } else if (mode === "slow") res.write(body.subarray(from, from + 1000));
  else res.end(body.subarray(from));
});

let d: typeof import("@/lib/downloads");
let e: typeof import("@/lib/engine");
let config: typeof import("@/lib/config");
const base = { name: "T", category: "T", description: "", repo: "a/b", revision: "main", file: "t.gguf", sizeBytes: file.length, sha256: crypto.createHash("sha256").update(file).digest("hex"), minRamGb: 1, recommendedRamGb: 2, maxContext: 4096, thinking: "none" as const, license: "MIT", licenseUrl: "https://example.com" };

beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  process.env.HF_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.resetModules();
  [d, e, config] = await Promise.all([import("@/lib/downloads"), import("@/lib/engine"), import("@/lib/config")]);
  config.updateConfig((c) => void (c.customModels = ["ok", "drop", "bad", "cancel"].map((id) => ({ ...base, id }))));
});
beforeEach(() => void (ranges = []));
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
const model = (id: string) => ({ ...base, id });

test("downloads, verifies and lists the model for the engine", async () => {
  mode = "ok";
  d.startDownload("ok");
  await vi.waitFor(() => expect(e.isInstalled("ok")).toBe(true), 10_000);
  expect(fs.readFileSync(e.modelPath("ok")).equals(file)).toBe(true);
  await vi.waitFor(() => expect(d.downloadView(model("ok"))).toBeNull());
  expect(fs.readFileSync(e.modelPath("ok").replace("ok.gguf", "presets.ini"), "utf8")).toContain("[ok]");
});

test("a dropped connection resumes where it stopped", async () => {
  mode = "drop-once";
  d.startDownload("drop");
  await vi.waitFor(() => expect(e.isInstalled("drop")).toBe(true), 15_000);
  expect(ranges[0]).toBeUndefined();
  expect(Number(/\d+/.exec(ranges[1]!)![0])).toBeGreaterThan(0);
  expect(fs.readFileSync(e.modelPath("drop")).equals(file)).toBe(true);
});

test("a file with the wrong checksum is thrown away", async () => {
  mode = "corrupt";
  d.startDownload("bad");
  await vi.waitFor(() => expect(d.downloadView(model("bad"))?.status).toBe("error"), 10_000);
  expect(e.isInstalled("bad")).toBe(false);
  expect(fs.existsSync(`${e.modelPath("bad")}.part`)).toBe(false);
});

test("cancel stops the download and removes the partial file", async () => {
  mode = "slow";
  d.startDownload("cancel");
  await vi.waitFor(() => expect(d.downloadView(model("cancel"))?.received).toBeGreaterThan(0), 5000);
  await d.cancelDownload("cancel");
  expect(fs.existsSync(`${e.modelPath("cancel")}.part`)).toBe(false);
  expect(d.downloadView(model("cancel"))).toBeNull();
});
