import { api } from "@/lib/api";
import { cancelDownload, startDownload } from "@/lib/downloads";

export const POST = api((_req, { id }) => startDownload(id));
export const DELETE = api((_req, { id }) => cancelDownload(id));
