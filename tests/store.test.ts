import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getStore, savedPg, switchDb } from "@/lib/db";
import { readPgInput, readTarget } from "@/lib/db/input";
import { explainOracleError, OracleStore, quickRetry } from "@/lib/db/oracle";
import { explainPgError, parsePgUrl, reachableHost } from "@/lib/db/postgres";
import { encrypt, getConfig, updateConfig } from "@/lib/config";
import { Store, type ChatStore } from "@/lib/db/store";
import type { Chat, Message } from "@/lib/types";

/** Set TEST_PG_URL to an empty PostgreSQL database to run the same checks there. */
const PG = process.env.TEST_PG_URL;
/** TEST_ORACLE_CONNECT, TEST_ORACLE_USER and TEST_ORACLE_PASSWORD do the same for Oracle. */
const ORA = process.env.TEST_ORACLE_CONNECT && { connectString: process.env.TEST_ORACLE_CONNECT, user: process.env.TEST_ORACLE_USER!, password: process.env.TEST_ORACLE_PASSWORD!, wallet: "", walletPassword: "" };
const run = Date.now().toString(36);
const chat = (id: string, title = id, at = 1_790_000_000_000): Chat => ({ id: `${run}-${id}`, title, model: "m", pinned: false, folder: "", persona: null, createdAt: at, updatedAt: at });
const msg = (id: string, chatId: string, content = "hi", at = 1_790_000_000_000): Message => ({ id: `${run}-${id}`, chatId: `${run}-${chatId}`, role: "user", content, reasoning: "", model: null, status: "done", tokens: 3, tps: 5.5, createdAt: at });

// Windows cannot delete the data folder while the database file is open.
afterAll(async () => (await getStore()).close());

describe.each([["sqlite"], ...(PG ? [["postgres"]] : []), ...(ORA ? [["oracle"]] : [])])("%s", (kind) => {
  let s: ChatStore;
  beforeAll(async () => void (s = kind === "sqlite" ? await Store.sqlite(":memory:") : kind === "oracle" ? await OracleStore.open(ORA as Exclude<typeof ORA, "" | undefined>) : await Store.postgres(parsePgUrl(PG!))));
  afterAll(() => s.close());

  test("saves, lists, renames and deletes", async () => {
    await s.createChat(chat("a", "First"));
    await s.addMessage(msg("2", "a", "second", 1_790_000_000_002));
    await s.addMessage(msg("1", "a", "first", 1_790_000_000_001));
    expect((await s.messages(`${run}-a`)).map((m) => m.content)).toEqual(["first", "second"]);
    expect(await s.getChat(`${run}-a`)).toEqual(chat("a", "First"));
    await s.updateChat(`${run}-a`, { title: "Renamed" });
    expect((await s.getChat(`${run}-a`))?.title).toBe("Renamed");
    await s.deleteChat(`${run}-a`);
    expect(await s.getChat(`${run}-a`)).toBeNull();
    expect(await s.messages(`${run}-a`)).toEqual([]);
  });

  test("an edited message replaces itself and everything after it, or nothing changes", async () => {
    await s.createChat(chat("e"));
    for (const n of [1, 2, 3]) await s.addMessage(msg(`e${n}`, "e", `m${n}`, 1_790_000_000_000 + n));
    const left = async () => (await s.messages(`${run}-e`)).map((m) => m.content);
    // e1 already exists, so adding it again fails and the delete must be undone.
    await expect(s.replaceMessages([`${run}-e2`, `${run}-e3`], msg("e1", "e", "clash"))).rejects.toThrow();
    expect(await left()).toEqual(["m1", "m2", "m3"]);
    await s.replaceMessages([`${run}-e2`, `${run}-e3`], msg("e4", "e", "edited", 1_790_000_000_009));
    expect(await left()).toEqual(["m1", "edited"]);
  });

  test("pins come first, and folder, persona, files and usage are kept", async () => {
    await s.createChat({ ...chat("p1"), pinned: true, folder: "کام", persona: "x" });
    await s.createChat({ ...chat("p2"), updatedAt: 1_800_000_000_000 });
    const mine = async () => (await s.listChats()).filter((c) => c.id.startsWith(`${run}-p`));
    expect((await mine()).map((c) => c.id)).toEqual([`${run}-p1`, `${run}-p2`]);
    expect((await mine())[0]).toMatchObject({ pinned: true, folder: "کام", persona: "x" });
    await s.updateChat(`${run}-p1`, { pinned: false, folder: "", persona: null });
    expect(await s.getChat(`${run}-p1`)).toEqual(chat("p1"));
    const extra = { files: [{ name: "a.txt", text: "x".repeat(50_000), tokens: 9 }], length: "short" as const };
    await s.addMessage({ ...msg("p1q", "p1"), extra });
    expect((await s.messages(`${run}-p1`))[0].extra).toEqual(extra);
    await s.addMessage({ ...msg("p1a", "p1"), role: "assistant", model: "mm", extra: { promptTokens: 77 } });
    expect((await s.usage()).filter((u) => u.model === "mm")).toEqual([{ model: "mm", tokens: 3, tps: 5.5, promptTokens: 77, createdAt: 1_790_000_000_000 }]);
  });

  test("search looks in titles and messages and treats % as a normal letter", async () => {
    await s.createChat(chat("s1", `Zebra ${run}`));
    await s.createChat(chat("s2", "Other"));
    await s.addMessage(msg("s2m", "s2", `growth was 50%_${run}`));
    expect((await s.listChats(`ZEBRA ${run}`)).map((c) => c.id)).toEqual([`${run}-s1`]);
    expect((await s.listChats(`50%_${run}`)).map((c) => c.id)).toEqual([`${run}-s2`]);
    expect(await s.listChats(`5%${run}`)).toEqual([]);
  });

  test("a backup restores fully, and restoring twice changes nothing", async () => {
    const data = {
      chats: Array.from({ length: 450 }, (_, i) => chat(`b${i}`)),
      messages: Array.from({ length: 450 }, (_, i) => msg(`bm${i}`, `b${i}`, "a\u0000b سلام 🙂")),
    };
    expect(await s.importAll(data)).toBe(450);
    expect(await s.importAll(data)).toBe(0);
    expect((await s.messages(`${run}-b7`))[0].content).toBe("ab سلام 🙂");
    expect((await s.exportAll()).chats.filter((c) => c.id.startsWith(`${run}-b`))).toHaveLength(450);
  });

  test("a broken backup leaves nothing behind", async () => {
    await expect(s.importAll({ chats: [chat("x")], messages: [msg("xm", "missing")] })).rejects.toThrow();
    expect(await s.getChat(`${run}-x`)).toBeNull();
  });
});

test("connection URLs", () => {
  expect(parsePgUrl("postgresql://me:p%40ss@db.example.com/app?sslmode=require")).toEqual({ host: "db.example.com", port: 5432, database: "app", user: "me", password: "p@ss", ssl: "require" });
  expect(parsePgUrl("postgres://me:x@localhost:6000/app").ssl).toBe("disable");
  expect(() => parsePgUrl("mysql://a:b@c/d")).toThrow();
  expect(() => parsePgUrl("postgres://localhost")).toThrow();
});

test("localhost is redirected only inside Docker", () => {
  expect(reachableHost("localhost", true)).toBe("host.docker.internal");
  expect(reachableHost("localhost", false)).toBe("localhost");
  expect(reachableHost("db.example.com", true)).toBe("db.example.com");
});

test("a database that cannot be reached keeps the old one working", async () => {
  const s = await getStore();
  await s.createChat(chat("keep"));
  const pg = { host: "127.0.0.1", port: 9, database: "d", user: "u", password: "p", ssl: "disable" as const };
  await expect(switchDb({ kind: "postgres", config: pg }, true)).rejects.toThrow(/Nothing is answering/);
  expect(getConfig().db.kind).toBe("sqlite");
  expect((await (await getStore()).getChat(`${run}-keep`))?.title).toBe("keep");
  expect(explainPgError({ code: "28P01" }, pg)).toMatch(/password/);
});

test.skipIf(!PG)("switching copies chats both ways and hides the password", async () => {
  const pg = parsePgUrl(PG!);
  await (await getStore()).createChat(chat("move"));
  await switchDb({ kind: "postgres", config: pg }, true);
  expect((await getStore()).kind).toBe("postgres");
  expect(await (await getStore()).getChat(`${run}-move`)).not.toBeNull();
  expect(JSON.stringify(getConfig().db)).not.toContain(pg.password);
  expect(savedPg()?.password).toBe(pg.password);

  // A saved password is reused for the same server, never sent to a different one.
  expect(readPgInput({ ...pg, password: null }).password).toBe(pg.password);
  expect(readPgInput({ ...pg, host: "evil.example.com", password: null }).password).toBe("");

  await (await getStore()).createChat(chat("back"));
  await switchDb({ kind: "sqlite" }, true);
  expect((await getStore()).kind).toBe("sqlite");
  expect(await (await getStore()).getChat(`${run}-back`)).not.toBeNull();
});

test("Oracle settings", async () => {
  expect(quickRetry("(description= (retry_count=20)(retry_delay=3)(address=(protocol=tcps)))")).toBe("(description= (retry_count=1)(retry_delay=3)(address=(protocol=tcps)))");
  const details = { connectString: "db.example.com/svc", user: "ADMIN", password: "x", wallet: "", walletPassword: "" };
  expect(readTarget({ kind: "oracle", details })).toEqual({ kind: "oracle", config: details });
  expect(() => readTarget({ kind: "oracle", details: { ...details, password: null } })).toThrow(/password/);
  expect(() => readTarget({ kind: "oracle", details: { ...details, wallet: "not a wallet" } })).toThrow(/ewallet/);
  expect(() => readTarget({ kind: "oracle", details: { ...details, connectString: null } })).toThrow(/connection string/);
  // The browser never gets the saved string back. Leaving it empty keeps it, and a new address never gets the old password.
  const before = getConfig().db;
  updateConfig((c) => void (c.db = { kind: "oracle", secret: encrypt(JSON.stringify(details)) }));
  expect(readTarget({ kind: "oracle", details: { ...details, connectString: null, password: null } })).toEqual({ kind: "oracle", config: details });
  expect(() => readTarget({ kind: "oracle", details: { ...details, connectString: "other.example.com/svc", password: null } })).toThrow(/password/);
  updateConfig((c) => void (c.db = before));
  expect(() => readTarget({ kind: "oracle", details: { ...details, connectString: "config-file:///etc/x" } })).toThrow();
  expect(explainOracleError(new Error("ORA-01017: invalid credential"))).toMatch(/password was refused/);
});

test("the Oracle driver loads, and an unreachable database is explained", async () => {
  const config = { connectString: "127.0.0.1:9/svc", user: "ADMIN", password: "x", wallet: "", walletPassword: "" };
  await expect(switchDb({ kind: "oracle", config }, true)).rejects.toThrow(/did not answer/);
  expect(getConfig().db.kind).toBe("sqlite");
});

test("a password with a loose % in a URL is explained", () => {
  expect(() => parsePgUrl("postgres://me:50%off@localhost/app")).toThrow("%25");
});
