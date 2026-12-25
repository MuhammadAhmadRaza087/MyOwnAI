import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { checkPassword } from "@/lib/auth";
import { getConfig, updateConfig } from "@/lib/config";

const script = path.resolve("scripts/set-password.mjs");
const file = path.join(process.env.DATA_DIR!, "config.json");
const hash = () => (JSON.parse(fs.readFileSync(file, "utf8")) as { owner: { hash: string } }).owner.hash;

/** Runs the script. With `keys` it believes it is in a terminal and gets them one after the other. */
function run(input: string | string[]): Promise<{ out: string; code: number | null }> {
  const typed = Array.isArray(input);
  const pretend = `Object.defineProperty(process.stdin, "isTTY", { value: true }); process.stdin.setRawMode = () => process.stdin; await import(${JSON.stringify(`file:///${script.replaceAll("\\", "/").replace(/^\//, "")}`)});`;
  const p = spawn(process.execPath, typed ? ["--input-type=module", "-e", pretend] : [script], { env: process.env });
  let out = "";
  let left = typed ? [...input] : [];
  const next = () => left.length && p.stdin.write(left.shift()!);
  p.stdout.on("data", (d) => {
    out += d;
    if (/: $/.test(String(d))) next();
  });
  p.stderr.on("data", (d) => (out += d));
  if (!typed) p.stdin.end(input);
  return new Promise((done) => p.on("close", (code) => done({ out, code })));
}

test("the installer pipes a password in", async () => {
  expect((await run("river-copper-lamp\n")).code).toBe(0);
  expect(await checkPassword("river-copper-lamp", hash())).toBe(true);
});

test("typed by hand it shows only stars, understands corrections and asks twice", async () => {
  const r = await run(["\nwrong\x15green-tablx\x7fe\x1b[D-window\r", "green-table-window\r"]);
  expect(r.code).toBe(0);
  expect(r.out).not.toMatch(/green|window|wrong/);
  expect(r.out).toContain("*****");
  expect(await checkPassword("green-table-window", hash())).toBe(true);
});

test("two different passwords change nothing", async () => {
  const before = hash();
  const r = await run(["green-table-window\r", "green-table-widow\r"]);
  expect(r.code).toBe(1);
  expect(r.out).toContain("not the same");
  expect(hash()).toBe(before);
});

test("the running app does not write over a password set from outside", async () => {
  getConfig();
  await run("quiet-harbor-stone\n");
  updateConfig((c) => void (c.settings.unloadAfter = 30));
  expect(await checkPassword("quiet-harbor-stone", hash())).toBe(true);
  expect(getConfig().settings.unloadAfter).toBe(30);
});
