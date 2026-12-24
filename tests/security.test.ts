import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { knownHost, limitBody } from "@/lib/api";
import { clientOf, createSession, endSessions, ensureOwner, validSession, weakPassword } from "@/lib/auth";
import { parsePgUrl } from "@/lib/db/postgres";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const root = path.resolve("app/api");
const routes = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts")).map((f) => f.replaceAll("\\", "/"));

/** Everything a stranger may reach. A new route must ask for a sign-in, or be added here on purpose. */
const OPEN = ["auth/login/route.ts", "auth/logout/route.ts", "health/route.ts", "warm/route.ts"];

test("every route but the four open ones refuses a visitor who is not signed in", async () => {
  await ensureOwner();
  expect(routes.length).toBeGreaterThan(20);
  let checked = 0;
  for (const f of routes.filter((r) => !OPEN.includes(r))) {
    const mod = (await import(path.join(root, f))) as Record<string, unknown>;
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      const handler = mod[method] as ((req: Request, ctx: object) => Promise<Response>) | undefined;
      if (!handler) continue;
      const res = await handler(new Request("http://localhost/x", { method, headers: { host: "localhost" }, ...(method === "GET" ? {} : { body: "{}" }) }), { params: Promise.resolve({ id: "x", name: "x" }) });
      expect(res.status, `${method} ${f}`).toBe(401);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(30);
});

test("a body is cut off at the limit, announced or not", async () => {
  const send = (body: BodyInit, headers = {}) => new Request("http://x/", { method: "POST", body, headers, duplex: "half" } as RequestInit);
  expect(await limitBody(send('{"a":1}'), 100).json()).toEqual({ a: 1 });
  expect(() => limitBody(send("x", { "content-length": "101" }), 100)).toThrow(/too big/);
  let sent = 0;
  const endless = new ReadableStream({ pull: (c) => void (sent++, c.enqueue(new Uint8Array(50))) });
  await expect(limitBody(send(endless), 1000).json()).rejects.toMatchObject({ status: 413 });
  expect(sent).toBeLessThan(40);

  const { POST } = await import("@/app/api/auth/login/route");
  const res = await POST(new Request("http://localhost/", { method: "POST", headers: { host: "localhost" }, body: JSON.stringify({ password: "x".repeat(9000) }) }), { params: Promise.resolve({}) });
  expect(res.status).toBe(413);
});

test("only the owner's own names are answered", () => {
  const allowed = ["chat.example.com"];
  for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "192.168.1.5", "my-pc:3000", "my-pc.local", "chat.example.com", "CHAT.example.com:443"]) expect(knownHost(h, allowed), h).toBe(true);
  for (const h of ["evil.com", "evil.com:3000", "chat.example.com.evil.com", "127.0.0.1.nip.io", "localhost.evil.com", "", null]) expect(knownHost(h, allowed), String(h)).toBe(false);
});

test("a whole IPv6 network counts as one visitor", () => {
  const who = (ip: string) => clientOf(new Request("http://x/", { headers: { "x-forwarded-for": `9.9.9.9, ${ip}` } }));
  expect(who("1.2.3.4")).toBe("1.2.3.4");
  expect(who("2001:db8:1:2:aaaa::1")).toBe(who("2001:db8:1:2:bbbb:1:2:3"));
  expect(who("2001:db8::1")).toBe("2001:db8:0:0");
  expect(who("2001:db8:1:3::1")).not.toBe(who("2001:db8:1:2::1"));
});

test("weak passwords are refused, in the app and in the script alike", () => {
  const cases: [string, boolean][] = [["short", false], ["password123", false], ["1234567890", false], ["aaaaaaaaaaaaaa", false], ["Qwerty12345", false], ["P@ssw0rd1234", false], ["river-copper-lamp", true], ["9f2c1ab07de4553e21", true]];
  for (const [p, good] of cases) {
    expect(weakPassword(p) === null, p).toBe(good);
    expect(spawnSync(process.execPath, ["scripts/set-password.mjs"], { input: `${p}\n` }).status === 0, p).toBe(good);
  }
});

test("signing out other devices ends every old session", async () => {
  await ensureOwner();
  const old = createSession();
  expect(validSession(old)).toBe(true);
  endSessions();
  expect(validSession(old)).toBe(false);
  expect(validSession(createSession())).toBe(true);
});

test("a database on the internet is encrypted unless the owner says otherwise", () => {
  const ssl = (host: string, q = "") => parsePgUrl(`postgres://u:p@${host}/d${q}`).ssl;
  expect(["db.example.com", "10.example.com", "8.8.8.8"].map((h) => ssl(h))).toEqual(["require", "require", "require"]);
  expect(["localhost", "postgres", "192.168.1.4", "172.17.0.1", "[::1]"].map((h) => ssl(h))).toEqual(Array(5).fill("disable"));
  expect(ssl("db.example.com", "?sslmode=disable")).toBe("disable");
});
