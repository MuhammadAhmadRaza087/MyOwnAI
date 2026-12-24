import { api } from "@/lib/api";
import { MAX_FILE_BYTES, uploaded } from "@/lib/files";
import { addDoc, deleteDoc } from "@/lib/knowledge";

/** Takes one file as the request body. */
export const POST = api(async (req, { id }) => {
  const { name, bytes } = await uploaded(req);
  return addDoc(id, name, bytes);
}, { maxBody: MAX_FILE_BYTES + 1024 });
export const DELETE = api((req, { id }) => deleteDoc(id, new URL(req.url).searchParams.get("doc") ?? ""));
