import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { EMBEDDER } from "./catalog";
import { downloadView } from "./downloads";
import { engine, ensureLoaded, isInstalled } from "./engine";
import { DATA_DIR } from "./env";
import { ApiError, messageOf } from "./errors";
import { readPages } from "./files";
import { estimateTokens, isBusy } from "./generation";
import { singleton } from "./singleton";
import type { KnowledgeBase, KnowledgeDoc, KnowledgeView, Source } from "./types";

/**
 * The owner's documents, cut into pieces. A question finds the best pieces in two ways:
 * by words (always works) and by meaning (needs the search model). Always kept in a file
 * on this machine, also when the chats are in another database.
 */

const PIECE_TOKENS = 220;
const MAX_PIECES = 3000;
/** The model puts the most important numbers first, so the first 256 of 768 are nearly as good and three times quicker. */
const DIMS = 256;
const BATCH = 4;
const RETRY_MS = 20_000;

const tokensOf = (s: string) => Math.max(1, estimateTokens(s) - 6);

/** Cuts at sentence and line ends. A short last sentence is repeated in the next piece, so nothing is torn from its context. */
export function pieces(text: string, max = PIECE_TOKENS): string[] {
  const parts: string[] = [];
  for (const unit of text.split(/(?<=\n)|(?<=[.!?۔؟।][ \t])/)) {
    let rest = unit;
    while (tokensOf(rest) > max) {
      // No sentence end in sight, as in tables or minified code: cut at a space, or anywhere.
      const fit = Math.max(1, Math.floor((rest.length * max) / tokensOf(rest)));
      const space = rest.lastIndexOf(" ", fit);
      const end = space > fit / 2 ? space + 1 : fit;
      parts.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    if (rest) parts.push(rest);
  }
  const out: string[] = [];
  let now: string[] = [];
  let size = 0;
  const close = () => {
    const piece = now.join("").trim();
    if (piece) out.push(piece);
  };
  for (const part of parts) {
    const n = tokensOf(part);
    if (size + n > max && size > 0) {
      close();
      const last = now.at(-1)!;
      const keep = now.length > 1 && tokensOf(last) + n <= max && tokensOf(last) < max / 4;
      now = keep ? [last] : [];
      size = keep ? tokensOf(last) : 0;
    }
    now.push(part);
    size += n;
  }
  close();
  return out;
}

const state = singleton("knowledge", () => ({ db: null as Database.Database | null, running: false, error: null as string | null, retryAt: 0, tps: 0 }));

function db(): Database.Database {
  if (state.db) return state.db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const d = new Database(path.join(/*turbopackIgnore: true*/ DATA_DIR, "knowledge.db"));
  d.pragma("journal_mode = WAL");
  d.pragma("foreign_keys = ON");
  d.exec(`
    create table if not exists bases (id text primary key, name text not null, created_at integer not null);
    create table if not exists docs (id text primary key, base_id text not null references bases(id) on delete cascade, name text not null, created_at integer not null);
    create table if not exists pieces (id integer primary key autoincrement, doc_id text not null references docs(id) on delete cascade, page integer, text text not null, vec blob, model text);
    create index if not exists pieces_doc on pieces (doc_id);
    create index if not exists docs_base on docs (base_id);
    create virtual table if not exists words using fts5 (text, content='pieces', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
    create trigger if not exists pieces_added after insert on pieces begin insert into words (rowid, text) values (new.id, new.text); end;
    create trigger if not exists pieces_gone after delete on pieces begin insert into words (words, rowid, text) values ('delete', old.id, old.text); end;
  `);
  // Numbers from different models cannot be compared.
  d.prepare("update pieces set vec = null where model is not null and model <> ?").run(EMBEDDER.id);
  return (state.db = d);
}

export function closeKnowledge(): void {
  state.db?.close();
  state.db = null;
}

export function listBases(): KnowledgeBase[] {
  const docs = db().prepare("select d.id, d.base_id as base, d.name, d.created_at as createdAt, count(p.id) as chunks, count(p.vec) as ready from docs d left join pieces p on p.doc_id = d.id group by d.id order by d.name collate nocase").all() as (KnowledgeDoc & { base: string })[];
  return (db().prepare("select id, name from bases order by created_at").all() as { id: string; name: string }[]).map((b) => ({
    ...b,
    docs: docs.filter((d) => d.base === b.id).map(({ base: _base, ...d }) => d),
  }));
}

export function knowledgeView(): KnowledgeView {
  void startIndexing();
  const { left, size } = db().prepare("select count(*) as left, coalesce(sum(length(text)), 0) as size from pieces where vec is null").get() as { left: number; size: number };
  const { id, name, sizeBytes, license, licenseUrl } = EMBEDDER;
  return {
    bases: listBases(),
    model: { id, name, sizeBytes, license, licenseUrl, installed: isInstalled(id), download: downloadView(EMBEDDER) },
    left,
    secondsLeft: state.tps && left ? Math.round(size / state.tps) : null,
    error: state.error,
  };
}

export const hasBase = (id: string) => !!db().prepare("select 1 from bases where id = ?").get(id);
function needBase(id: string): void {
  if (!hasBase(id)) throw new ApiError(404, "This knowledge base does not exist any more.");
}

export function createBase(name: string): { id: string } {
  const id = crypto.randomUUID();
  db().prepare("insert into bases values (?, ?, ?)").run(id, name, Date.now());
  return { id };
}
export function renameBase(id: string, name: string): void {
  needBase(id);
  db().prepare("update bases set name = ? where id = ?").run(name, id);
}
export const deleteBase = (id: string) => void db().prepare("delete from bases where id = ?").run(id);
export const deleteDoc = (base: string, doc: string) => void db().prepare("delete from docs where id = ? and base_id = ?").run(doc, base);

/** Adds a file. One with the same name is replaced, so a changed document can simply be added again. */
export async function addDoc(base: string, name: string, bytes: Uint8Array): Promise<{ chunks: number }> {
  needBase(base);
  const cut = (await readPages(bytes)).flatMap((p) => pieces(p.text).map((text) => ({ page: p.page, text })));
  if (cut.length > MAX_PIECES) throw new ApiError(413, `This file is too long: ${cut.length} pieces, and ${MAX_PIECES} are allowed. Split it into smaller files.`);
  needBase(base); // It can be deleted while a long PDF is being read.
  const id = crypto.randomUUID();
  const d = db();
  d.transaction(() => {
    d.prepare("delete from docs where base_id = ? and name = ?").run(base, name);
    d.prepare("insert into docs values (?, ?, ?, ?)").run(id, base, name, Date.now());
    const add = d.prepare("insert into pieces (doc_id, page, text) values (?, ?, ?)");
    for (const c of cut) add.run(id, c.page, c.text);
  })();
  state.retryAt = 0;
  void startIndexing();
  return { chunks: cut.length };
}

/** Asks the search model for the numbers of each text, shortened and scaled to length 1. */
async function embed(texts: string[], signal: AbortSignal): Promise<Float32Array[]> {
  await ensureLoaded(EMBEDDER.id, signal, () => {});
  const res = await engine("/v1/embeddings", { method: "POST", signal, body: JSON.stringify({ model: EMBEDDER.id, input: texts }) });
  if (!res.ok) throw new ApiError(502, `The search model answered with an error (${res.status}).`);
  const { data } = (await res.json()) as { data: { index: number; embedding: number[] }[] };
  if (data.length !== texts.length) throw new ApiError(502, "The search model gave an incomplete answer.");
  return data
    .sort((a, b) => a.index - b.index)
    .map(({ embedding }) => {
      const v = Float32Array.from(embedding.slice(0, DIMS));
      const size = Math.hypot(...v) || 1;
      return v.map((x) => x / size);
    });
}

/** Works through new pieces in the background. Waits while an answer is written, because a small machine cannot do both well. */
export async function startIndexing(): Promise<void> {
  if (state.running || Date.now() < state.retryAt || !isInstalled(EMBEDDER.id)) return;
  state.running = true;
  try {
    for (;;) {
      const rows = db().prepare("select p.id, p.text, d.name from pieces p join docs d on d.id = p.doc_id where p.vec is null order by p.id limit ?").all(BATCH) as { id: number; text: string; name: string }[];
      if (!rows.length) break;
      if (isBusy()) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      const started = Date.now();
      const vecs = await embed(rows.map((r) => `title: ${r.name} | text: ${r.text}`), AbortSignal.timeout(5 * 60 * 1000));
      const save = db().prepare("update pieces set vec = ?, model = ? where id = ?");
      db().transaction(() => rows.forEach((r, i) => save.run(Buffer.from(vecs[i].buffer), EMBEDDER.id, r.id)))();
      // Characters per second, smoothed. Only used to say how long the rest takes.
      const speed = rows.reduce((n, r) => n + r.text.length, 0) / ((Date.now() - started) / 1000);
      state.tps = state.tps ? state.tps * 0.8 + speed * 0.2 : speed;
      state.error = null;
    }
  } catch (e) {
    state.error = messageOf(e);
    state.retryAt = Date.now() + RETRY_MS;
    // At start the app is up before the engine, so it has to try again without anyone asking.
    setTimeout(() => void startIndexing(), RETRY_MS + 100).unref();
  } finally {
    state.running = false;
  }
}

const ENGLISH = /\b(the|is|are|was|what|when|which|who|whose|why|how|does|did|can|could|where|my|of|will|should|with|from|give|tell|explain)\b/i;

/**
 * True for Roman Urdu and the like: Latin letters, but none of the small words English needs.
 * The search model knows Urdu script and English well, and Latin-letter Urdu much less.
 */
export const needsEnglish = (text: string) => /[a-z]/i.test(text) && !/[^\u0000-\u024f\u2000-\u206f]/.test(text) && !ENGLISH.test(text);

/** Any of the words may match, except those found in so many pieces that they say nothing. */
function wordQuery(text: string): string {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? [])].slice(0, 40).map((w) => `"${w}"`);
  const { n } = db().prepare("select count(*) as n from pieces").get() as { n: number };
  const count = db().prepare("select count(*) as n from words where words match ?");
  const telling = words.filter((w) => (count.get(w) as { n: number }).n <= Math.max(3, n * 0.15));
  return (telling.length ? telling : words).join(" OR ");
}

type Hit = { id: number; score: number };

/** Puts rankings together by position, because their scores cannot be compared. */
export function mergeRanks(lists: { hits: Hit[]; weight: number }[]): number[] {
  const total = new Map<number, number>();
  for (const { hits, weight } of lists) hits.forEach((h, i) => total.set(h.id, (total.get(h.id) ?? 0) + weight / (10 + i)));
  return [...total.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

function byWords(base: string, text: string): Hit[] {
  const words = wordQuery(text);
  if (!words) return [];
  return db().prepare("select p.id, bm25(words) as score from words join pieces p on p.id = words.rowid join docs d on d.id = p.doc_id where words match ? and d.base_id = ? order by score limit 12").all(words, base) as Hit[];
}

async function byMeaning(base: string, texts: string[], signal: AbortSignal): Promise<Hit[][]> {
  if (!isInstalled(EMBEDDER.id)) return [];
  const rows = db().prepare("select p.id, p.vec from pieces p join docs d on d.id = p.doc_id where d.base_id = ? and p.vec is not null").all(base) as { id: number; vec: Buffer }[];
  if (!rows.length) return [];
  const vecs = rows.map((r) => ({ id: r.id, v: new Float32Array(r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.vec.byteLength)) }));
  return (await embed(texts.map((t) => `task: search result | query: ${t}`), signal)).map((q) =>
    vecs
      .map(({ id, v }) => {
        let score = 0;
        for (let i = 0; i < DIMS; i++) score += v[i] * q[i];
        return { id, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 12),
  );
}

/** The same search in other words, with how much it counts. */
export type Phrasing = { text: string; weight: number };

/**
 * The best pieces for a question, at most `room` tokens together but always one if anything matches.
 * `known` are pieces the model already has from the turns just before.
 */
export async function searchBase(base: string, phrasings: Phrasing[], room: number, known: Set<number>, signal: AbortSignal): Promise<Source[]> {
  const asked = phrasings.map((p) => ({ ...p, text: p.text.slice(0, 1500) }));
  const lists = asked.map((p) => ({ hits: byWords(base, p.text), weight: p.weight * 0.7 }));
  try {
    (await byMeaning(base, asked.map((p) => p.text), signal)).forEach((hits, i) => lists.push({ hits, weight: asked[i].weight }));
  } catch (e) {
    if (signal.aborted) throw e;
    // Words alone still give an answer.
    console.error("Search by meaning failed:", messageOf(e));
  }
  const get = db().prepare("select p.id, d.name as doc, p.page, p.text from pieces p join docs d on d.id = p.doc_id where p.id = ?");
  const out: Source[] = [];
  let used = 0;
  for (const id of mergeRanks(lists).slice(0, 5)) {
    if (known.has(id)) continue;
    const s = get.get(id) as Source;
    const n = tokensOf(s.text);
    if (out.length && used + n > room) break;
    out.push(s);
    used += n;
  }
  return out;
}
