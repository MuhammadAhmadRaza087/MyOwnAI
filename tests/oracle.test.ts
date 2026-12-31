import net from "node:net";
import oracledb, { type Pool } from "oracledb";
import { afterEach, expect, test, vi } from "vitest";
import { lowService, OracleStore } from "@/lib/db/oracle";

const config = { connectString: "db.example.com/svc", user: "ADMIN", password: "x", wallet: "", walletPassword: "" };
const stuck = () => Promise.reject(Object.assign(new Error("NJS-040: connection request timeout"), { code: "NJS-040" }));

/** A pool that works until `stuck` is set. A stuck pool also never finishes closing, like the real one. */
function fakePool() {
  const db = { callTimeout: 0, execute: vi.fn(async () => ({ rows: [] })), commit: async () => {}, rollback: async () => {}, close: async () => {} };
  const pool = { stuck: false, db, getConnection: vi.fn(async () => (pool.stuck ? stuck() : db)), close: vi.fn(() => (pool.stuck ? new Promise<void>(() => {}) : Promise.resolve())) };
  return pool;
}

function usePools(...pools: ReturnType<typeof fakePool>[]) {
  const create = vi.spyOn(oracledb, "createPool") as unknown as ReturnType<typeof vi.fn>;
  for (const p of pools) create.mockResolvedValueOnce(p as unknown as Pool);
  return create;
}

afterEach(() => void vi.restoreAllMocks());

test("a stuck Oracle pool is replaced once, and waiting requests go through", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const [first, second] = [fakePool(), fakePool()];
  const create = usePools(first, second);
  const store = await OracleStore.open(config);
  first.stuck = true;
  expect(await Promise.all([store.listChats(), store.listChats(), store.getChat("a")])).toEqual([[], [], null]);
  expect(create).toHaveBeenCalledTimes(2);
  expect(first.close).toHaveBeenCalledTimes(1);
  expect(second.db.callTimeout).toBeGreaterThan(0);
  await store.close();
  expect(second.close).toHaveBeenCalledWith(0);
});

test("an Autonomous Database is always used through its low service", async () => {
  const string = (name: string) => `(description=(address=(protocol=tcps)(port=1521)(host=adb.eu-1.oraclecloud.com))(connect_data=(service_name=${name}.adb.oraclecloud.com)))`;
  expect(lowService(string("abc_my_high_db_high"))).toBe(string("abc_my_high_db_low"));
  expect(lowService(string("abc_db_medium"))).toBe(string("abc_db_low"));
  for (const same of [string("abc_db_low"), string("abc_db_tp"), "db.example.com/sales_high"]) expect(lowService(same)).toBe(same);
  const pool = fakePool();
  const create = usePools(pool);
  await (await OracleStore.open({ ...config, connectString: string("abc_db_high") })).close();
  expect(create.mock.calls[0][0]).toMatchObject({ connectString: string("abc_db_low") });
});

test("other Oracle errors do not replace the pool", async () => {
  const pool = fakePool();
  const create = usePools(pool);
  const store = await OracleStore.open(config);
  pool.getConnection.mockRejectedValueOnce(new Error("ORA-01017: invalid credential"));
  await expect(store.listChats()).rejects.toThrow("ORA-01017");
  expect(create).toHaveBeenCalledTimes(1);
  await store.close();
});

test("a database that goes silent during sign-in gives an error instead of hanging", async () => {
  // Accepts the connection the way Oracle does, and then never says another word.
  const accept = Buffer.alloc(45);
  accept.writeUInt16BE(45, 0);
  accept[4] = 2;
  accept.writeUInt16BE(318, 8);
  accept[22] = accept[23] = 4;
  accept.writeUInt32BE(8192, 32);
  accept.writeUInt32BE(65535, 36);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on("error", () => {});
    s.once("data", () => s.write(accept));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const real = oracledb.createPool.bind(oracledb) as (o: oracledb.PoolAttributes) => Promise<Pool>;
  (vi.spyOn(oracledb, "createPool") as unknown as ReturnType<typeof vi.fn>).mockImplementation((o: oracledb.PoolAttributes) => real({ ...o, queueTimeout: 500 }));
  try {
    const { port } = server.address() as net.AddressInfo;
    await expect(OracleStore.open({ ...config, connectString: `127.0.0.1:${port}/svc` })).rejects.toThrow("NJS-040");
    expect(sockets.size).toBe(1);
  } finally {
    for (const s of sockets) s.destroy();
    server.close();
  }
});
