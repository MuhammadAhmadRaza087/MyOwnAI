import { api } from "@/lib/api";
import { listBackups, manualBackup } from "@/lib/backup";

export const GET = api(() => ({ backups: listBackups() }));

/** Saves a backup on the server right now. */
export const POST = api(async () => {
  await manualBackup();
  return { backups: listBackups() };
});
