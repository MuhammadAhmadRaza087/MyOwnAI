import { api } from "@/lib/api";
import { currentTarget, getStore } from "@/lib/db";
import { IN_DOCKER } from "@/lib/env";
import { messageOf } from "@/lib/errors";

/** Never returns passwords, the wallet or the Oracle connection string. */
export const GET = api(async () => {
  const t = currentTarget();
  let error: string | null = null;
  try {
    const store = await getStore();
    await store.listChats();
    error = store.offline?.reason ?? null;
  } catch (e) {
    error = messageOf(e);
  }
  return {
    kind: t.kind,
    pg: t.kind === "postgres" ? { host: t.config.host, port: t.config.port, database: t.config.database, user: t.config.user, ssl: t.config.ssl } : null,
    oracle: t.kind === "oracle" ? { user: t.config.user, hasWallet: !!t.config.wallet } : null,
    inDocker: IN_DOCKER,
    error,
  };
});
