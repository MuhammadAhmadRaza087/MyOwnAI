import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { sameOrigin } from "@/lib/api";
import { checkPassword, createSession, ensureOwner, loginBlocked, recordLogin, setPassword, validSession } from "@/lib/auth";
import { decrypt, encrypt, getConfig } from "@/lib/config";

test("the password is stored only as a hash, by the app and by the script", async () => {
  const file = path.join(process.env.DATA_DIR!, "config.json");
  await setPassword("changed-in-app");
  expect(await checkPassword("changed-in-app", getConfig().owner!.hash)).toBe(true);
  expect(await checkPassword("wrong", getConfig().owner!.hash)).toBe(false);
  expect(fs.readFileSync(file, "utf8")).not.toContain("changed-in-app");

  const run = (input: string) => spawnSync(process.execPath, ["scripts/set-password.mjs"], { input, encoding: "utf8" });
  expect(run("short\n").status).toBe(1);
  expect(run("p\u00e4ss $'\" w\u00f6rd\r\n").status).toBe(0);
  const saved = JSON.parse(fs.readFileSync(file, "utf8")).owner;
  expect(await checkPassword("p\u00e4ss $'\" w\u00f6rd", saved.hash)).toBe(true);
  expect(saved.version).toBe(getConfig().owner!.version + 1); // signs every device out
});

test("sessions expire, resist tampering and end when the password changes", async () => {
  await ensureOwner();
  const token = createSession();
  expect(validSession(token)).toBe(true);
  expect(validSession(undefined)).toBe(false);
  expect(validSession("a.b.c")).toBe(false);
  expect(validSession(token.replace(/^\d+/, "999"))).toBe(false);
  expect(validSession(token, Date.now() + 31 * 86_400_000)).toBe(false);
  await setPassword("another-password");
  expect(validSession(token)).toBe(false);
});

test("eight wrong passwords block one address, not others", () => {
  for (let i = 0; i < 8; i++) recordLogin("1.1.1.1", false, 1000);
  expect(loginBlocked("1.1.1.1", 2000)).toBe(true);
  expect(loginBlocked("2.2.2.2", 2000)).toBe(false);
  expect(loginBlocked("1.1.1.1", 1000 + 16 * 60_000)).toBe(false);
});

test("secrets survive a round trip and are not stored in the clear", () => {
  const sealed = encrypt("s3cret");
  expect(sealed).not.toContain("s3cret");
  expect(decrypt(sealed)).toBe("s3cret");
  expect(() => decrypt(`AAAA${sealed.slice(4)}`)).toThrow();
});

test("writes from another site are refused", () => {
  const req = (h: Record<string, string>) => new Request("http://x/", { method: "POST", headers: h });
  expect(sameOrigin(req({ host: "a.com", origin: "https://a.com" }))).toBe(true);
  expect(sameOrigin(req({ host: "a.com", origin: "https://evil.com" }))).toBe(false);
  expect(sameOrigin(req({ host: "a.com", origin: "null" }))).toBe(false);
  expect(sameOrigin(req({ host: "a.com" }))).toBe(true);
});
