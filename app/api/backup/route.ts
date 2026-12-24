import { api } from "@/lib/api";
import { makeBackup, restoreBackup } from "@/lib/backup";

export const GET = api(
  async () =>
    new Response(await makeBackup(), {
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="myownai-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    }),
);

export const POST = api(async (req) => restoreBackup(await req.json()), { maxBody: 512 * 1024 * 1024 });
