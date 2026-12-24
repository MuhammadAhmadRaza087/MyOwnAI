import { api } from "@/lib/api";
import { listBackups } from "@/lib/backup";

export const GET = api(() => ({ backups: listBackups() }));
