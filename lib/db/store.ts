import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { Kysely, PostgresDialect, SqliteDialect, sql } from "kysely";
import pg from "pg";
import type { Chat, ChatChange, Message, Offline, UsageRow } from "../types";
import { reachableHost, type PgConfig } from "./postgres";

type ChatRow = { id: string; title: string; model: string | null; pinned: number; folder: string | null; persona: string | null; created_at: number; updated_at: number };
type MessageRow = {
  id: string;
  chat_id: string;
  role: string;
  content: string;
  reasoning: string;
  model: string | null;
  status: string;
  tokens: number | null;
  tps: number | null;
  created_at: number;
  extra: string | null;
};
type Schema = { mol_chats: ChatRow; mol_messages: MessageRow };

export type Backup = { chats: Chat[]; messages: Message[] };

/** What the app needs from a database. */
export interface ChatStore {
  readonly kind: "sqlite" | "postgres" | "oracle";
  /** Set while the owner's database is away. See failover.ts. */
  readonly offline?: Offline | null;
  /** Only where chats can wait on this machine: hands them to another database. */
  moveTo?(to: ChatStore, commit: () => void): Promise<void>;
  close(): Promise<void>;
  listChats(search?: string): Promise<Chat[]>;
  getChat(id: string): Promise<Chat | null>;
  messages(chatId: string): Promise<Message[]>;
  createChat(chat: Chat): Promise<void>;
  updateChat(id: string, change: ChatChange): Promise<void>;
  deleteChat(id: string): Promise<void>;
  addMessage(m: Message): Promise<void>;
  deleteMessage(id: string): Promise<void>;
  /** Removes some messages and adds one in their place. All or nothing. */
  replaceMessages(remove: string[], add: Message): Promise<void>;
  /** One small row per answer, for the Usage page. */
  usage(): Promise<UsageRow[]>;
  exportAll(): Promise<Backup>;
  /** Adds everything that is not here yet. All or nothing. Returns the number of new chats. */
  importAll(data: Backup): Promise<number>;
}

const toChat = (r: ChatRow): Chat => ({ id: r.id, title: r.title, model: r.model, pinned: !!r.pinned, folder: r.folder ?? "", persona: r.persona, createdAt: r.created_at, updatedAt: r.updated_at });
const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  chatId: r.chat_id,
  role: r.role as Message["role"],
  content: r.content,
  reasoning: r.reasoning,
  model: r.model,
  status: r.status as Message["status"],
  tokens: r.tokens,
  tps: r.tps,
  createdAt: r.created_at,
  ...(r.extra ? { extra: JSON.parse(r.extra) as Message["extra"] } : {}),
});
const chatRow = (c: Chat): ChatRow => ({ id: c.id, title: c.title, model: c.model, pinned: c.pinned ? 1 : 0, folder: c.folder || null, persona: c.persona, created_at: c.createdAt, updated_at: c.updatedAt });
// PostgreSQL text cannot hold NUL, and a model can emit one.
export const clean = (s: string) => s.replaceAll("\u0000", "");
/** JSON writes NUL as an escape, so it is taken out of the values and not of the text. */
export const packExtra = (m: Message) => (m.extra && Object.keys(m.extra).length ? JSON.stringify(m.extra, (_k, v) => (typeof v === "string" ? clean(v) : v)) : null);
export const toUsage = (r: { model: string | null; tokens: number | null; tps: number | null; extra: string | null; created_at: number }): UsageRow => ({
  model: r.model,
  tokens: r.tokens ?? 0,
  tps: r.tps,
  promptTokens: (r.extra ? (JSON.parse(r.extra) as Message["extra"]) : undefined)?.promptTokens ?? 0,
  createdAt: r.created_at,
});
const messageRow = (m: Message): MessageRow => ({
  id: m.id,
  chat_id: m.chatId,
  role: m.role,
  content: clean(m.content),
  reasoning: clean(m.reasoning),
  model: m.model,
  status: m.status,
  tokens: m.tokens,
  tps: m.tps,
  created_at: m.createdAt,
  extra: packExtra(m),
});

const BATCH = 200;

/** Chat storage. The same queries run on SQLite and PostgreSQL. */
export class Store implements ChatStore {
  private constructor(
    readonly kind: "sqlite" | "postgres",
    private db: Kysely<Schema>,
  ) {}

  static async sqlite(file: string): Promise<Store> {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const raw = new Database(file);
    raw.pragma("journal_mode = WAL");
    raw.pragma("foreign_keys = ON");
    return new Store("sqlite", new Kysely<Schema>({ dialect: new SqliteDialect({ database: raw }) })).init();
  }

  static async postgres(c: PgConfig): Promise<Store> {
    const pool = new pg.Pool({
      host: reachableHost(c.host),
      port: c.port,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: c.ssl === "disable" ? false : { rejectUnauthorized: c.ssl === "verify" },
      max: 5,
      connectionTimeoutMillis: 10_000,
      // int8 arrives as text by default. Millisecond timestamps fit in a JS number.
      types: { getTypeParser: ((oid: number, format?: "text") => (oid === 20 ? Number : pg.types.getTypeParser(oid, format))) as typeof pg.types.getTypeParser },
    });
    // Without a listener, a dropped idle connection would crash the whole app.
    pool.on("error", (e) => console.error("PostgreSQL connection lost:", e.message));
    return new Store("postgres", new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) })).init();
  }

  private async init(): Promise<Store> {
    try {
      await this.db.schema
        .createTable("mol_chats")
        .ifNotExists()
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("model", "text")
        .addColumn("created_at", "bigint", (c) => c.notNull())
        .addColumn("updated_at", "bigint", (c) => c.notNull())
        .execute();
      await this.db.schema
        .createTable("mol_messages")
        .ifNotExists()
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("chat_id", "text", (c) => c.notNull().references("mol_chats.id").onDelete("cascade"))
        .addColumn("role", "text", (c) => c.notNull())
        .addColumn("content", "text", (c) => c.notNull())
        .addColumn("reasoning", "text", (c) => c.notNull())
        .addColumn("model", "text")
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("tokens", "integer")
        .addColumn("tps", "double precision")
        .addColumn("created_at", "bigint", (c) => c.notNull())
        .execute();
      await this.db.schema.createIndex("mol_messages_chat").ifNotExists().on("mol_messages").columns(["chat_id", "created_at"]).execute();
      await this.addColumns();
      return this;
    } catch (e) {
      await this.close().catch(() => {});
      throw e;
    }
  }

  /** Columns that came after the first version. Older databases get them here, with their data untouched. */
  private async addColumns(): Promise<void> {
    const wanted = [
      ["mol_chats", "pinned", "integer not null default 0"],
      ["mol_chats", "folder", "text"],
      ["mol_chats", "persona", "text"],
      ["mol_messages", "extra", "text"],
    ];
    for (const [table, column, type] of wanted) {
      if (this.kind === "sqlite") {
        const have = await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(this.db);
        if (have.rows.some((r) => r.name === column)) continue;
      }
      await sql`alter table ${sql.raw(table)} add column ${sql.raw(this.kind === "sqlite" ? "" : "if not exists")} ${sql.raw(`${column} ${type}`)}`.execute(this.db);
    }
  }

  close(): Promise<void> {
    return this.db.destroy();
  }

  async listChats(search = ""): Promise<Chat[]> {
    let q = this.db.selectFrom("mol_chats").selectAll().orderBy("pinned", "desc").orderBy("updated_at", "desc").limit(500);
    const term = search.trim().toLowerCase();
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
      q = q.where((eb) =>
        eb.or([
          sql<boolean>`lower(title) like ${like} escape '\\'`,
          eb.exists(
            eb
              .selectFrom("mol_messages")
              .select("mol_messages.id")
              .whereRef("mol_messages.chat_id", "=", "mol_chats.id")
              .where(sql<boolean>`lower(mol_messages.content) like ${like} escape '\\'`),
          ),
        ]),
      );
    }
    return (await q.execute()).map(toChat);
  }

  async getChat(id: string): Promise<Chat | null> {
    const row = await this.db.selectFrom("mol_chats").selectAll().where("id", "=", id).executeTakeFirst();
    return row ? toChat(row) : null;
  }

  async messages(chatId: string): Promise<Message[]> {
    const rows = await this.db.selectFrom("mol_messages").selectAll().where("chat_id", "=", chatId).orderBy("created_at").orderBy("id").execute();
    return rows.map(toMessage);
  }

  async createChat(chat: Chat): Promise<void> {
    await this.db.insertInto("mol_chats").values(chatRow(chat)).execute();
  }

  async updateChat(id: string, change: ChatChange): Promise<void> {
    const set: Partial<ChatRow> = {};
    if (change.title !== undefined) set.title = change.title;
    if (change.model !== undefined) set.model = change.model;
    if (change.pinned !== undefined) set.pinned = change.pinned ? 1 : 0;
    if (change.folder !== undefined) set.folder = change.folder || null;
    if (change.persona !== undefined) set.persona = change.persona;
    if (change.updatedAt !== undefined) set.updated_at = change.updatedAt;
    if (Object.keys(set).length) await this.db.updateTable("mol_chats").set(set).where("id", "=", id).execute();
  }

  async deleteChat(id: string): Promise<void> {
    await this.db.deleteFrom("mol_chats").where("id", "=", id).execute();
  }

  async addMessage(m: Message): Promise<void> {
    await this.db.insertInto("mol_messages").values(messageRow(m)).execute();
  }

  async deleteMessage(id: string): Promise<void> {
    await this.db.deleteFrom("mol_messages").where("id", "=", id).execute();
  }

  async replaceMessages(remove: string[], add: Message): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      for (let i = 0; i < remove.length; i += BATCH)
        await tx
          .deleteFrom("mol_messages")
          .where("id", "in", remove.slice(i, i + BATCH))
          .execute();
      await tx.insertInto("mol_messages").values(messageRow(add)).execute();
    });
  }

  async usage(): Promise<UsageRow[]> {
    const rows = await this.db.selectFrom("mol_messages").select(["model", "tokens", "tps", "extra", "created_at"]).where("role", "=", "assistant").orderBy("created_at").execute();
    return rows.map(toUsage);
  }

  async exportAll(): Promise<Backup> {
    const chats = await this.db.selectFrom("mol_chats").selectAll().orderBy("created_at").execute();
    const messages = await this.db.selectFrom("mol_messages").selectAll().orderBy("created_at").orderBy("id").execute();
    return { chats: chats.map(toChat), messages: messages.map(toMessage) };
  }

  async importAll(data: Backup): Promise<number> {
    return this.db.transaction().execute(async (tx) => {
      let added = 0;
      for (let i = 0; i < data.chats.length; i += BATCH) {
        const res = await tx
          .insertInto("mol_chats")
          .values(data.chats.slice(i, i + BATCH).map(chatRow))
          .onConflict((oc) => oc.column("id").doNothing())
          .executeTakeFirst();
        added += Number(res.numInsertedOrUpdatedRows ?? 0);
      }
      for (let i = 0; i < data.messages.length; i += BATCH) {
        await tx
          .insertInto("mol_messages")
          .values(data.messages.slice(i, i + BATCH).map(messageRow))
          .onConflict((oc) => oc.column("id").doNothing())
          .execute();
      }
      return added;
    });
  }
}
