import fs from "node:fs";
import { ApiError, messageOf } from "../errors";
import type { Chat, ChatChange, Message, Offline, UsageRow } from "../types";
import { Store, type Backup, type ChatStore } from "./store";

const NAMES = { sqlite: "built-in", postgres: "PostgreSQL", oracle: "Oracle" };

class TooSlow extends Error {}

/** Gives up waiting. The work itself may still finish later, so it must be harmless if it does. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new TooSlow("The database took too long to answer.")), ms)));
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

type Options = {
  kind: ChatStore["kind"];
  /** Connects to the owner's database. */
  open: () => Promise<ChatStore>;
  /** Where chats wait while that database is away. Never the built-in database itself, which can hold older chats. */
  file: string;
  /** Already connected, right after a switch. */
  opened?: ChatStore;
  limitMs?: number;
  retryMs?: number;
};

/**
 * Keeps the app working when the owner's own database does not answer. New chats then go to a file on this machine,
 * and move over by themselves once the database is back. Chats that are only in the database cannot be read or changed
 * until then, and this says so instead of pretending.
 */
export class FailoverStore implements ChatStore {
  readonly kind: ChatStore["kind"];
  offline: Offline | null = null;
  private remote: Promise<ChatStore> | null;
  private local: ChatStore | null = null;
  private started: Promise<void> | null = null;
  private leaving: Promise<void> | null = null;
  /** Set while chats move over. Everything else waits, so nothing is written in between and lost. */
  private moving: Promise<void> | null = null;
  private active = 0;
  private timer: NodeJS.Timeout | undefined;
  private recovering = false;
  private closed = false;
  /** Chats of the database, so an answer that can only be saved here still gets the right name. */
  private seen = new Map<string, Chat>();
  /** Chats of the database that hold only their newest messages here. */
  private partial = new Set<string>();
  private limit: number;

  constructor(private o: Options) {
    this.kind = o.kind;
    this.limit = o.limitMs ?? 15_000;
    this.remote = o.opened ? Promise.resolve(o.opened) : null;
  }

  /** Chats left from before a restart are moved over first. */
  private async start(): Promise<void> {
    if (!fs.existsSync(this.o.file)) return;
    const local = await Store.sqlite(this.o.file);
    if (!(await local.listChats()).length) return local.close();
    this.local = local;
    this.offline = { kind: this.kind, since: Date.now(), reason: "Chats kept on this machine are being moved over." };
    this.retry(0);
  }

  private async use<T>(work: (s: ChatStore) => Promise<T>, fallback: (local: ChatStore) => Promise<T>, ms = this.limit): Promise<T> {
    await (this.started ??= this.start());
    while (this.moving) await this.moving;
    if (this.closed) throw new ApiError(409, "The database was switched. Try again.");
    if (this.offline) {
      this.active++;
      try {
        return await fallback(this.local!);
      } finally {
        this.active--;
      }
    }
    const tried = (this.remote ??= this.o.open());
    let store: ChatStore | undefined;
    try {
      return await within(ms, tried.then((s) => work((store = s))));
    } catch (e) {
      // A refused value is not an outage. Reading the chat list tells the two apart for every kind of database.
      if (store && !(e instanceof TooSlow) && (await this.answers(store))) throw e;
      if (this.remote === tried) await (this.leaving ??= this.leave(e, tried).finally(() => (this.leaving = null)));
      return this.use(work, fallback, ms);
    }
  }

  private async answers(s: ChatStore): Promise<boolean> {
    return within(this.limit, s.listChats()).then(() => true, () => false);
  }

  private async leave(e: unknown, tried: Promise<ChatStore>): Promise<void> {
    this.local ??= await Store.sqlite(this.o.file);
    this.offline = { kind: this.kind, since: Date.now(), reason: messageOf(e) };
    this.remote = null;
    console.error(`The ${NAMES[this.kind]} database is not answering. New chats are kept on this machine. Reason:`, this.offline.reason);
    // Not awaited: closing a broken connection can take long.
    void tried.then((s) => s.close()).catch(() => {});
    this.retry();
  }

  private retry(ms = this.o.retryMs ?? 60_000): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => void this.recover(), ms);
    this.timer.unref();
  }

  private async recover(): Promise<void> {
    if (this.recovering || this.closed || !this.offline) return;
    this.recovering = true;
    const opening = this.o.open();
    try {
      const store = await within(this.limit, opening);
      await within(this.limit, store.listChats());
      await this.moveTo(store, () => {
        if (this.closed) throw new Error("closed");
        this.remote = opening;
        this.offline = null;
      });
      console.log(`The ${NAMES[this.kind]} database is back. Chats kept on this machine were moved over.`);
    } catch (e) {
      void opening.then((s) => s.close()).catch(() => {});
      if (this.offline) this.offline = { ...this.offline, reason: messageOf(e) };
      this.retry();
    } finally {
      this.recovering = false;
    }
  }

  /** Copies the waiting chats, then runs `commit`, and only after that removes them here. A failure leaves everything as it was. */
  async moveTo(to: ChatStore, commit: () => void): Promise<void> {
    while (this.moving) await this.moving;
    let done = () => {};
    this.moving = new Promise((ok) => (done = ok));
    try {
      while (this.active) await new Promise((ok) => setTimeout(ok, 10));
      if (!this.local && fs.existsSync(this.o.file)) this.local = await Store.sqlite(this.o.file);
      const local = this.local;
      const data = local && (await local.exportAll());
      if (data?.chats.length) {
        // Skips what is already there, so a write that did arrive before the outage is not doubled.
        await within(60_000, to.importAll(data));
        for (const c of data.chats) if (this.partial.has(c.id)) await within(this.limit, to.updateChat(c.id, { model: c.model, updatedAt: c.updatedAt }));
      }
      commit();
      if (local && data) await this.empty(local, data).catch((e) => console.error("The copy of moved chats could not be removed:", messageOf(e)));
    } finally {
      this.moving = null;
      done();
    }
  }

  private async empty(local: ChatStore, data: Backup): Promise<void> {
    this.local = null;
    this.partial.clear();
    for (const c of data.chats) await local.deleteChat(c.id);
    await local.close();
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    await this.local?.close().catch(() => {});
    await (await this.remote?.catch(() => null))?.close();
  }

  private away(): ApiError {
    return new ApiError(503, `This is in your ${NAMES[this.kind]} database, which is not answering right now. It is safe, and will be here again when the database is back.`);
  }

  private async mustHave(local: ChatStore, id: string): Promise<Chat> {
    const chat = await local.getChat(id);
    if (!chat) throw this.away();
    return chat;
  }

  private remember<T extends Chat | null>(chat: T): T {
    if (chat) this.seen.set(chat.id, chat);
    return chat;
  }

  async listChats(search = ""): Promise<Chat[]> {
    // A search reads every message, which is allowed to take longer.
    return this.use(async (s) => (await s.listChats(search)).map((c) => this.remember(c)), (l) => l.listChats(search), search.trim() ? Math.max(this.limit, 60_000) : this.limit);
  }

  getChat(id: string): Promise<Chat | null> {
    return this.use(async (s) => this.remember(await s.getChat(id)), (l) => this.mustHave(l, id));
  }

  messages(chatId: string): Promise<Message[]> {
    return this.use(
      (s) => s.messages(chatId),
      async (l) => {
        await this.mustHave(l, chatId);
        return l.messages(chatId);
      },
    );
  }

  createChat(chat: Chat): Promise<void> {
    this.remember(chat);
    return this.use((s) => s.createChat(chat), (l) => l.createChat(chat));
  }

  updateChat(id: string, change: ChatChange): Promise<void> {
    return this.use(
      (s) => s.updateChat(id, change),
      async (l) => {
        await this.mustHave(l, id);
        // Names, pins and folders of a chat that is really elsewhere would be lost.
        if (this.partial.has(id) && Object.keys(change).some((k) => k !== "model" && k !== "updatedAt")) throw this.away();
        await l.updateChat(id, change);
      },
    );
  }

  deleteChat(id: string): Promise<void> {
    return this.use(
      (s) => s.deleteChat(id),
      async (l) => {
        await this.mustHave(l, id);
        if (this.partial.has(id)) throw this.away();
        await l.deleteChat(id);
      },
    );
  }

  /** An answer can take minutes. If the database went away meanwhile, the answer is still kept, under the name of its chat. */
  addMessage(m: Message): Promise<void> {
    return this.use(
      (s) => s.addMessage(m),
      async (l) => {
        if (!(await l.getChat(m.chatId))) {
          await l.createChat(this.seen.get(m.chatId) ?? { id: m.chatId, title: "Saved message", model: m.model, pinned: false, folder: "", persona: null, createdAt: m.createdAt, updatedAt: m.createdAt });
          this.partial.add(m.chatId);
        }
        await l.addMessage(m);
      },
    );
  }

  deleteMessage(id: string): Promise<void> {
    return this.use(
      (s) => s.deleteMessage(id),
      async (l) => {
        if (!(await l.exportAll()).messages.some((m) => m.id === id)) throw this.away();
        await l.deleteMessage(id);
      },
    );
  }

  replaceMessages(remove: string[], add: Message): Promise<void> {
    return this.use(
      (s) => s.replaceMessages(remove, add),
      async (l) => {
        await this.mustHave(l, add.chatId);
        await l.replaceMessages(remove, add);
      },
    );
  }

  usage(): Promise<UsageRow[]> {
    return this.use((s) => s.usage(), (l) => l.usage());
  }

  /** Never answers with the few chats kept here: a backup or a copy made from those would look complete and not be. */
  exportAll(): Promise<Backup> {
    return this.use((s) => s.exportAll(), () => Promise.reject(new ApiError(503, `Your ${NAMES[this.kind]} database is not answering, so its chats cannot be read right now. Try again when it is back.`)), 5 * 60_000);
  }

  importAll(data: Backup): Promise<number> {
    return this.use((s) => s.importAll(data), (l) => l.importAll(data), 10 * 60_000);
  }
}
