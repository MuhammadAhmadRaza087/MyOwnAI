import { api } from "@/lib/api";
import { deleteBackup, listBackups, readBackup, restoreBackup } from "@/lib/backup";

export const GET = api(
  (_req, { name }) => new Response(readBackup(name), { headers: { "content-type": "application/json", "cache-control": "no-store", "content-disposition": `attachment; filename="${name}"` } }),
);

/** Restores it. Only adds chats that are missing. */
export const POST = api((_req, { name }) => restoreBackup(JSON.parse(readBackup(name))));

export const DELETE = api((_req, { name }) => {
  deleteBackup(name);
  return { backups: listBackups() };
});
