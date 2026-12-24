import { api } from "@/lib/api";
import { MAX_FILE_BYTES, readFile, uploaded } from "@/lib/files";

/** Takes a file as the request body and returns its text. The file itself is not saved. */
export const POST = api(async (req) => {
  const { name, bytes } = await uploaded(req);
  return readFile(name, bytes);
}, { maxBody: MAX_FILE_BYTES + 1024 });
