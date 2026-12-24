import { z } from "zod";
import { savedOracle, savedPg, type Target } from "./index";
import { oracleConfigSchema } from "./oracle";
import { parsePgUrl, pgConfigSchema, type PgConfig } from "./postgres";

const secret = z.string().max(100_000).nullable();
const pgInput = z.union([z.object({ url: z.string().min(1, "Paste a connection URL").max(2000) }), pgConfigSchema.extend({ password: secret })]);
const oracleInput = oracleConfigSchema.extend({ connectString: oracleConfigSchema.shape.connectString.nullable(), password: secret, wallet: secret, walletPassword: secret });

/** Accepts a connection URL or separate fields. A null password means "keep the saved one". */
export function readPgInput(raw: unknown): PgConfig {
  const v = pgInput.parse(raw);
  if ("url" in v) return parsePgUrl(v.url);
  const saved = savedPg();
  // Only for the same server and user, so the saved password is never sent anywhere new.
  const same = saved && saved.host === v.host && saved.port === v.port && saved.user === v.user;
  return { ...v, password: v.password ?? (same ? saved.password : "") };
}

export function readTarget(raw: unknown): Target {
  const { kind, details } = z.object({ kind: z.enum(["sqlite", "postgres", "oracle"]), details: z.unknown().optional() }).parse(raw);
  if (kind === "sqlite") return { kind };
  if (kind === "postgres") return { kind, config: readPgInput(details) };
  const v = oracleInput.parse(details);
  const saved = savedOracle();
  const connectString = v.connectString ?? saved?.connectString ?? "";
  const same = saved && saved.connectString === connectString && saved.user === v.user;
  const keep = (value: string | null, old: string | undefined) => value ?? (same ? (old ?? "") : "");
  return {
    kind,
    config: oracleConfigSchema.parse({ ...v, connectString, password: keep(v.password, saved?.password), wallet: keep(v.wallet, saved?.wallet), walletPassword: keep(v.walletPassword, saved?.walletPassword) }),
  };
}
