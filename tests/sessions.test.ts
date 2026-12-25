import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { createSession, ensureOwner, sessionOf, setPassword, validSession } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { deviceName, dropSessions, listSessions, touchSession } from "@/lib/sessions";

const DAY = 86_400_000;
const list = (now?: number) => listSessions(getConfig().owner!.version, now);
const file = path.join(process.env.DATA_DIR!, "sessions.json");
beforeAll(ensureOwner);
beforeEach(() => void dropSessions(() => true));

test("one device can be signed out while the others stay in", () => {
  const phone = createSession(Date.now(), { name: "Chrome on Android", ip: "1.2.3.4" });
  const pc = createSession(Date.now(), { name: "Firefox on Windows", ip: "" });
  expect(list().map((s) => s.name).sort()).toEqual(["Chrome on Android", "Firefox on Windows"]);
  expect(dropSessions((s) => s.id === sessionOf(phone)!.id)).toBe(1);
  expect([validSession(phone), validSession(pc)]).toEqual([false, true]);
});

test("an id from one cookie does not work with the signature of another", () => {
  const [a, b] = [createSession().split("."), createSession().split(".")];
  expect(validSession([a[0], a[1], b[2], a[3]].join("."))).toBe(false);
});

test("a new password and old age take devices off the list", async () => {
  createSession(Date.now() - 31 * DAY);
  expect(list()).toHaveLength(0);
  createSession();
  expect(list()).toHaveLength(1);
  await setPassword("another-long-password");
  expect(list()).toHaveLength(0);
});

test("the list is saved for a restart and holds nothing that could sign anyone in", () => {
  const token = createSession();
  const text = fs.readFileSync(file, "utf8");
  expect(JSON.parse(text)).toHaveLength(1);
  expect(text).not.toContain(token.split(".")[3]);
});

test("the last use is kept in memory and written now and then", () => {
  const s = sessionOf(createSession())!;
  const saved = () => JSON.parse(fs.readFileSync(file, "utf8"))[0].seenAt;
  const start = saved();
  touchSession(s, "", start + 60_000);
  expect([list()[0].seenAt, saved()]).toEqual([start + 60_000, start]);
  touchSession(s, "", start + 6 * 60_000);
  expect(saved()).toBe(start + 6 * 60_000);
});

test("devices get names people know", () => {
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0";
  expect(deviceName(`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`)).toBe("Chrome on Android");
  expect(deviceName(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/140.0.0.0`)).toBe("Edge on Windows");
  expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
  expect(deviceName("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe("Firefox on Linux");
  expect(deviceName(null)).toBe("Unknown device");
});
