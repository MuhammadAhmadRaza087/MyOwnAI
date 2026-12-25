import { api } from "@/lib/api";
import { currentSession } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { dropSessions, listSessions } from "@/lib/sessions";
import type { Device } from "@/lib/types";

export const GET = api(async () => {
  const mine = (await currentSession())?.id;
  const now = Date.now();
  const devices = listSessions(getConfig().owner?.version ?? 0, now).map((s): Device => ({ id: s.id, name: s.name, ip: s.ip, createdAt: s.createdAt, idleSeconds: Math.round((now - s.seenAt) / 1000), current: s.id === mine }));
  return { devices: devices.sort((a, b) => Number(b.current) - Number(a.current)) };
});

/** Signs every other device out and keeps this one in. */
export const DELETE = api(async () => {
  const mine = (await currentSession())?.id;
  return { ended: dropSessions((s) => s.id !== mine) };
});
