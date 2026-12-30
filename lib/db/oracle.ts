import type { Connection, Pool } from "oracledb";
import { z } from "zod";
import type { Chat, ChatChange, Message, UsageRow } from "../types";
import { clean, packExtra, toUsage, type Backup, type ChatStore } from "./store";

export const oracleConfigSchema = z.object({
  // "config-..." strings make the driver read settings from files and other services.
  connectString: z.string().trim().min(1, "Paste the connection string").max(4000).refine((s) => !/^config-/i.test(s), "This kind of connection string is not supported"),
  user: z.string().trim().min(1, "Enter a user").max(128),
  password: z.string().min(1, "Enter the database password").max(1024),
  /** Contents of ewallet.pem. Only needed when the database requires mutual TLS. */
  wallet: z.string().max(100_000).refine((s) => !s || s.includes("-----BEGIN "), "Choose the ewallet.pem file from the wallet zip"),
  walletPassword: z.string().max(1024),
});
export type OracleConfig = z.infer<typeof oracleConfigSchema>;

/** Oracle's own strings retry 20 times, which would leave the Test button hanging for minutes. */
export const quickRetry = (s: string) => s.replace(/\(\s*retry_count\s*=\s*\d+\s*\)/gi, "(retry_count=1)");

export function explainOracleError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/ORA-01017|ORA-01005/.test(text)) return "The user or password was refused. For an Autonomous Database the user is usually ADMIN.";
  if (/ORA-28000/.test(text)) return "This database user is locked. Unlock it or reset its password in the Oracle console.";
  if (/ORA-12506|NJS-518|ORA-12514|ORA-12505/.test(text)) return "Oracle refused the connection. Check that the database is running and that this machine's IP address is on its access list.";
  if (/ORA-01031|ORA-01950/.test(text)) return "This user is not allowed to create or fill tables.";
  if (/NJS-505|NJS-506|certificate|ssl|tls|wallet/i.test(text)) return "The secure connection failed. Either turn off \"Require mutual TLS\" for the database and copy the TLS string, or add the wallet file and its password.";
  if (/NJS-50[0-9]|NJS-51[0-9]|ENOTFOUND|ECONNREFUSED|timeout|timed out/i.test(text)) return "The database did not answer. Check that it is running, and that the connection string was copied in full.";
  return text;
}

/** Every place in the pool was taken for the whole wait. */
const poolIsStuck = (e: unknown) => (e as { code?: string } | null)?.code === "NJS-040";

type Row = Record<string, string | number | null>;
const toChat = (r: Row): Chat => ({ id: r.ID as string, title: (r.TITLE as string) ?? "", model: r.MODEL_ID as string | null, pinned: Number(r.PINNED) === 1, folder: (r.FOLDER as string) ?? "", persona: r.PERSONA as string | null, createdAt: Number(r.CREATED_AT), updatedAt: Number(r.UPDATED_AT) });
const toMessage = (r: Row): Message => ({
  id: r.ID as string,
  chatId: r.CHAT_ID as string,
  role: r.MSG_ROLE as Message["role"],
  // Oracle stores an empty string as NULL.
  content: (r.CONTENT as string) ?? "",
  reasoning: (r.REASONING as string) ?? "",
  model: r.MODEL_ID as string | null,
  status: r.MSG_STATUS as Message["status"],
  tokens: r.TOKENS as number | null,
  tps: r.TPS as number | null,
  createdAt: Number(r.CREATED_AT),
  ...(r.EXTRA ? { extra: JSON.parse(r.EXTRA as string) as Message["extra"] } : {}),
});

const INSERT_CHAT = "INSERT INTO mol_chats (id, title, model_id, created_at, updated_at, pinned, folder, persona) VALUES (:1, :2, :3, :4, :5, :6, :7, :8)";
const INSERT_MESSAGE = "INSERT INTO mol_messages (id, chat_id, msg_role, content, reasoning, model_id, msg_status, tokens, tps, created_at, extra) VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)";
const chatBinds = (c: Chat) => [c.id, clean(c.title).slice(0, 500), c.model, c.createdAt, c.updatedAt, c.pinned ? 1 : 0, c.folder || null, c.persona];
const messageBinds = (m: Message) => [m.id, m.chatId, m.role, clean(m.content), clean(m.reasoning), m.model, m.status, m.tokens, m.tps, m.createdAt, packExtra(m)];

const TABLES: [string, string][] = [
  ["MOL_CHATS", "CREATE TABLE mol_chats (id VARCHAR2(100) PRIMARY KEY, title VARCHAR2(500 CHAR), model_id VARCHAR2(200), created_at NUMBER(19) NOT NULL, updated_at NUMBER(19) NOT NULL)"],
  [
    "MOL_MESSAGES",
    "CREATE TABLE mol_messages (id VARCHAR2(100) PRIMARY KEY, chat_id VARCHAR2(100) NOT NULL REFERENCES mol_chats (id) ON DELETE CASCADE, msg_role VARCHAR2(20) NOT NULL, content CLOB, reasoning CLOB, model_id VARCHAR2(200), msg_status VARCHAR2(20) NOT NULL, tokens NUMBER(10), tps NUMBER, created_at NUMBER(19) NOT NULL)",
  ],
  ["MOL_MESSAGES_CHAT", "CREATE INDEX mol_messages_chat ON mol_messages (chat_id, created_at)"],
];

/** Added after the first version, so a database made by an older version gets them too. */
const COLUMNS: [string, string, string][] = [
  ["MOL_CHATS", "PINNED", "NUMBER(1) DEFAULT 0 NOT NULL"],
  ["MOL_CHATS", "FOLDER", "VARCHAR2(200 CHAR)"],
  ["MOL_CHATS", "PERSONA", "VARCHAR2(100)"],
  ["MOL_MESSAGES", "EXTRA", "CLOB"],
];

/**
 * An Autonomous Database may choose to run a query in parallel. Those wait in a queue for free workers,
 * and on a small database that wait may never end. Chats are small, so nothing here needs it.
 */
async function noParallel(db: Connection): Promise<void> {
  await db.execute("ALTER SESSION DISABLE PARALLEL QUERY");
  await db.execute("ALTER SESSION DISABLE PARALLEL DML");
}

/** Chat storage on Oracle, such as the free Autonomous Database. Oracle's SQL differs enough to need its own queries. */
export class OracleStore implements ChatStore {
  readonly kind = "oracle" as const;
  private keepAwake: NodeJS.Timeout;
  private renewing: Promise<void> | null = null;
  /** False until the tables are there, and again after close(). Only an open store replaces its pool. */
  private ready = false;

  private constructor(
    private pool: Pool,
    private newPool: () => Promise<Pool>,
  ) {
    // Free databases are stopped after a stretch with no activity.
    this.keepAwake = setInterval(() => void this.rows("SELECT COUNT(*) AS n FROM mol_chats").catch((e) => console.error("Oracle keep-awake failed:", e.message)), 12 * 60 * 60 * 1000);
    this.keepAwake.unref();
  }

  static async open(c: OracleConfig): Promise<OracleStore> {
    const { default: oracledb } = await import("oracledb");
    oracledb.fetchAsString = [oracledb.CLOB];
    oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
    const newPool = () =>
      oracledb.createPool({
        connectString: quickRetry(c.connectString),
        user: c.user,
        password: c.password,
        ...(c.wallet ? { walletContent: c.wallet, walletPassword: c.walletPassword } : {}),
        connectTimeout: 20,
        // Minutes. Notices a connection that a firewall or a stopped database dropped without a word.
        expireTime: 1,
        poolMin: 0,
        poolMax: 4,
        queueTimeout: 30_000,
        // Runs once for every new connection, before its first query.
        sessionCallback: (db: Connection, _tag: string, done: (e?: Error) => void) => void noParallel(db).then(() => done(), done),
      });
    const store = new OracleStore(await newPool(), newPool);
    try {
      const have = new Set((await store.rows("SELECT object_name AS name FROM user_objects WHERE object_name LIKE 'MOL%'")).map((r) => r.NAME));
      for (const [name, ddl] of TABLES) if (!have.has(name)) await store.run((db) => db.execute(ddl));
      const columns = new Set((await store.rows("SELECT table_name || '.' || column_name AS name FROM user_tab_columns WHERE table_name LIKE 'MOL%'")).map((r) => r.NAME));
      for (const [table, column, type] of COLUMNS) if (!columns.has(`${table}.${column}`)) await store.run((db) => db.execute(`ALTER TABLE ${table} ADD (${column} ${type})`));
      store.ready = true;
      return store;
    } catch (e) {
      await store.close().catch(() => {});
      throw e;
    }
  }

  /**
   * The driver has no time limit on signing in, and a connection that hangs there blocks the whole pool for good.
   * So when no place comes free, a new pool takes over. Nothing has been sent yet, so trying again is safe.
   */
  private async connect(): Promise<Connection> {
    const pool = this.pool;
    try {
      return await pool.getConnection();
    } catch (e) {
      if (!poolIsStuck(e) || !this.ready) throw e;
      // Many requests give up at the same moment. Only the first one replaces the pool.
      if (this.pool === pool) await (this.renewing ??= this.renew().finally(() => (this.renewing = null)));
      return this.pool.getConnection();
    }
  }

  private async renew(): Promise<void> {
    console.error("Oracle connections are stuck. Starting with new ones.");
    const fresh = await this.newPool();
    if (!this.ready) return fresh.close(0);
    const old = this.pool;
    this.pool = fresh;
    // Work that is still running gets a minute to finish. Not awaited, because closing a stuck pool can take forever.
    void old.close(60).catch(() => {});
  }

  /** One connection, one transaction: commits at the end, undoes everything on an error. */
  private async run<T>(work: (db: Connection) => Promise<T>): Promise<T> {
    const db = await this.connect();
    try {
      // Per round trip, so a long import is fine.
      db.callTimeout = 60_000;
      const out = await work(db);
      await db.commit();
      return out;
    } catch (e) {
      await db.rollback().catch(() => {});
      throw e;
    } finally {
      await db.close().catch(() => {});
    }
  }

  private rows(sql: string, binds: (string | number)[] = []): Promise<Row[]> {
    return this.run(async (db) => (await db.execute<Row>(sql, binds)).rows ?? []);
  }

  async close(): Promise<void> {
    this.ready = false;
    clearInterval(this.keepAwake);
    // A stuck pool never finishes closing, and that must not hold up a database switch or an error message.
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((done) => (timer = setTimeout(done, 3000)));
    await Promise.race([this.pool.close(0), limit]).finally(() => clearTimeout(timer));
  }

  async listChats(search = ""): Promise<Chat[]> {
    const term = search.trim().toLowerCase();
    const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
    const where = term
      ? "WHERE LOWER(c.title) LIKE :1 ESCAPE '\\' OR EXISTS (SELECT 1 FROM mol_messages m WHERE m.chat_id = c.id AND LOWER(m.content) LIKE :2 ESCAPE '\\')"
      : "";
    return (await this.rows(`SELECT c.* FROM mol_chats c ${where} ORDER BY c.pinned DESC, c.updated_at DESC FETCH FIRST 500 ROWS ONLY`, term ? [like, like] : [])).map(toChat);
  }

  async getChat(id: string): Promise<Chat | null> {
    const [row] = await this.rows("SELECT * FROM mol_chats WHERE id = :1", [id]);
    return row ? toChat(row) : null;
  }

  async messages(chatId: string): Promise<Message[]> {
    return (await this.rows("SELECT * FROM mol_messages WHERE chat_id = :1 ORDER BY created_at, id", [chatId])).map(toMessage);
  }

  async createChat(chat: Chat): Promise<void> {
    await this.run((db) => db.execute(INSERT_CHAT, chatBinds(chat)));
  }

  async updateChat(id: string, change: ChatChange): Promise<void> {
    const set: [string, string | number | null][] = [];
    if (change.title !== undefined) set.push(["title", change.title]);
    if (change.model !== undefined) set.push(["model_id", change.model]);
    if (change.pinned !== undefined) set.push(["pinned", change.pinned ? 1 : 0]);
    if (change.folder !== undefined) set.push(["folder", change.folder || null]);
    if (change.persona !== undefined) set.push(["persona", change.persona]);
    if (change.updatedAt !== undefined) set.push(["updated_at", change.updatedAt]);
    if (!set.length) return;
    const sql = `UPDATE mol_chats SET ${set.map(([name], i) => `${name} = :${i + 1}`).join(", ")} WHERE id = :${set.length + 1}`;
    await this.run((db) => db.execute(sql, [...set.map(([, v]) => v), id]));
  }

  async deleteChat(id: string): Promise<void> {
    await this.run((db) => db.execute("DELETE FROM mol_chats WHERE id = :1", [id]));
  }

  async addMessage(m: Message): Promise<void> {
    await this.run((db) => db.execute(INSERT_MESSAGE, messageBinds(m)));
  }

  async deleteMessage(id: string): Promise<void> {
    await this.run((db) => db.execute("DELETE FROM mol_messages WHERE id = :1", [id]));
  }

  async replaceMessages(remove: string[], add: Message): Promise<void> {
    await this.run(async (db) => {
      for (const id of remove) await db.execute("DELETE FROM mol_messages WHERE id = :1", [id]);
      await db.execute(INSERT_MESSAGE, messageBinds(add));
    });
  }

  async usage(): Promise<UsageRow[]> {
    const rows = await this.rows("SELECT model_id, tokens, tps, extra, created_at FROM mol_messages WHERE msg_role = 'assistant' ORDER BY created_at");
    return rows.map((r) => toUsage({ model: r.MODEL_ID as string | null, tokens: r.TOKENS as number | null, tps: r.TPS as number | null, extra: r.EXTRA as string | null, created_at: Number(r.CREATED_AT) }));
  }

  async exportAll(): Promise<Backup> {
    return {
      chats: (await this.rows("SELECT * FROM mol_chats ORDER BY created_at")).map(toChat),
      messages: (await this.rows("SELECT * FROM mol_messages ORDER BY created_at, id")).map(toMessage),
    };
  }

  async importAll(data: Backup): Promise<number> {
    return this.run(async (db) => {
      const ids = async (table: string) => new Set(((await db.execute<Row>(`SELECT id FROM ${table}`)).rows ?? []).map((r) => r.ID as string));
      const chats = await ids("mol_chats");
      const messages = await ids("mol_messages");
      let added = 0;
      for (const c of data.chats) {
        if (chats.has(c.id)) continue;
        chats.add(c.id);
        await db.execute(INSERT_CHAT, chatBinds(c));
        added++;
      }
      for (const m of data.messages) {
        if (messages.has(m.id)) continue;
        messages.add(m.id);
        await db.execute(INSERT_MESSAGE, messageBinds(m));
      }
      return added;
    });
  }
}
