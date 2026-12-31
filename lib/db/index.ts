import path from "node:path";
import { decrypt, encrypt, getConfig, updateConfig } from "../config";
import { DATA_DIR } from "../env";
import { ApiError } from "../errors";
import { singleton } from "../singleton";
import { FailoverStore } from "./failover";
import { explainOracleError, oracleConfigSchema, OracleStore, type OracleConfig } from "./oracle";
import { explainPgError, pgConfigSchema, type PgConfig } from "./postgres";
import { Store, type ChatStore } from "./store";

export type Target = { kind: "sqlite" } | { kind: "postgres"; config: PgConfig } | { kind: "oracle"; config: OracleConfig };

const holder = singleton("store", () => ({ current: null as Promise<ChatStore> | null, switching: false }));

export const sqliteFile = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "chats.db");

/** Chats made while the owner's own database is away wait here. */
const waitingFile = () => path.join(/*turbopackIgnore: true*/ DATA_DIR, "waiting.db");

/** A database on another machine can go away. The built-in one is a file here and needs no stand-in. */
const guarded = (t: Target, opened?: ChatStore): ChatStore => new FailoverStore({ kind: t.kind, open: () => openTarget(t), file: waitingFile(), opened });

export function currentTarget(): Target {
  const { db } = getConfig();
  if (db.kind === "sqlite") return { kind: "sqlite" };
  const saved = JSON.parse(decrypt(db.secret));
  return db.kind === "postgres" ? { kind: "postgres", config: pgConfigSchema.parse(saved) } : { kind: "oracle", config: oracleConfigSchema.parse(saved) };
}

export function savedPg(): PgConfig | null {
  const t = currentTarget();
  return t.kind === "postgres" ? t.config : null;
}

export function savedOracle(): OracleConfig | null {
  const t = currentTarget();
  return t.kind === "oracle" ? t.config : null;
}

/** Connects and creates the tables if they are missing. */
export async function openTarget(t: Target): Promise<ChatStore> {
  if (t.kind === "sqlite") return Store.sqlite(sqliteFile());
  try {
    return t.kind === "postgres" ? await Store.postgres(t.config) : await OracleStore.open(t.config);
  } catch (e) {
    throw new ApiError(400, t.kind === "postgres" ? explainPgError(e, t.config) : explainOracleError(e));
  }
}

export function getStore(): Promise<ChatStore> {
  if (holder.switching) throw new ApiError(409, "The database is being switched. Try again in a moment.");
  if (!holder.current) {
    const target = currentTarget();
    const opening = target.kind === "sqlite" ? openTarget(target) : Promise.resolve(guarded(target));
    holder.current = opening;
    // A failed open must not stick, or the app would need a restart after the database comes back.
    opening.catch(() => {
      if (holder.current === opening) holder.current = null;
    });
  }
  return holder.current;
}

/**
 * Moves to another database. The old one stays in use until the new one is open and,
 * if asked, holds a copy of every chat. The old data is never deleted. Chats that waited here for the old one always go along.
 */
export async function switchDb(target: Target, copy: boolean): Promise<{ copied: number }> {
  if (holder.switching) throw new ApiError(409, "The database is already being switched.");
  // When leaving a database that is down there is nothing to copy from, so only require it for a copy.
  const from = copy ? await getStore() : await getStore().catch(() => null);
  holder.switching = true;
  let to: ChatStore | null = null;
  try {
    to = await openTarget(target);
    const copied = copy && from ? await to.importAll(await from.exportAll()) : 0;
    const save = () =>
      updateConfig((c) => {
        c.db = target.kind === "sqlite" ? target : { kind: target.kind, secret: encrypt(JSON.stringify(target.config)) };
      });
    if (from?.moveTo) await from.moveTo(to, save);
    else save();
    holder.current = Promise.resolve(target.kind === "sqlite" ? to : guarded(target, to));
    if (from) await from.close().catch(() => {});
    return { copied };
  } catch (e) {
    if (to) await to.close().catch(() => {});
    throw e;
  } finally {
    holder.switching = false;
  }
}
