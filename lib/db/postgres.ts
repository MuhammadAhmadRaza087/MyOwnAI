import { z } from "zod";
import { IN_DOCKER } from "../env";
import { ApiError } from "../errors";
import type { SslMode } from "../types";

export const pgConfigSchema = z.object({
  host: z.string().trim().min(1, "Enter a host").max(255),
  port: z.coerce.number().int().min(1).max(65535),
  database: z.string().trim().min(1, "Enter a database name").max(255),
  user: z.string().trim().min(1, "Enter a user").max(255),
  password: z.string().max(1024),
  ssl: z.enum(["disable", "require", "verify"]),
});
export type PgConfig = z.infer<typeof pgConfigSchema>;

/** Turns postgres://user:pass@host:5432/db?sslmode=require into separate fields. */
export function parsePgUrl(text: string): PgConfig {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    throw new ApiError(400, "That is not a valid connection URL.");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new ApiError(400, "The URL must start with postgres:// or postgresql://");
  const mode = u.searchParams.get("sslmode");
  // Without sslmode, chats would cross the internet unencrypted. A server on this machine or home network may do without.
  const near = /^(localhost|127\.|10\.\d+\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|[^.]+$)|\.(local|internal)$/i.test(u.hostname);
  const ssl: SslMode = mode === "verify-full" || mode === "verify-ca" ? "verify" : mode === "require" || mode === "prefer" || (!mode && !near) ? "require" : "disable";
  const plain = (part: string) => {
    try {
      return decodeURIComponent(part);
    } catch {
      throw new ApiError(400, 'The URL has a "%" that is not part of a code. Write it as %25, or use "Fill in details" instead.');
    }
  };
  return pgConfigSchema.parse({
    host: plain(u.hostname).replace(/^\[|\]$/g, ""),
    port: u.port || 5432,
    database: plain(u.pathname.slice(1)),
    user: plain(u.username),
    password: plain(u.password),
    ssl,
  });
}

/** Inside a container "localhost" is the container itself, so point it at the real machine. */
export function reachableHost(host: string, inDocker = IN_DOCKER): string {
  return inDocker && ["localhost", "127.0.0.1", "::1"].includes(host.toLowerCase()) ? "host.docker.internal" : host;
}

/** Database errors in words a beginner can act on. */
export function explainPgError(e: unknown, c: PgConfig): string {
  const err = e as { code?: string; message?: string };
  switch (err.code) {
    case "ECONNREFUSED":
      return `Nothing is answering at ${c.host}:${c.port}. Is PostgreSQL running, and does it accept network connections?`;
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `The host "${c.host}" was not found. Check the spelling.`;
    case "ETIMEDOUT":
      return `${c.host}:${c.port} did not answer in time. A firewall may be blocking it.`;
    case "28P01":
    case "28000":
      return "The user or password was refused.";
    case "3D000":
      return `There is no database named "${c.database}". Create it first.`;
    case "42501":
      return `The user "${c.user}" is not allowed to create tables in this database.`;
  }
  if (/does not support SSL/i.test(err.message ?? "")) return "This server does not use SSL. Set SSL to Off.";
  if (/timeout/i.test(err.message ?? "")) return `${c.host}:${c.port} did not answer in time. A firewall may be blocking it.`;
  return err.message || "Could not connect.";
}
