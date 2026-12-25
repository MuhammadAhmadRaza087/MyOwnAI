import pkg from "../package.json";
import { BRAND } from "./brand";
import { getConfig } from "./config";
import { singleton } from "./singleton";

/** Where the newest version number is read from: package.json in the default branch of the public repository, whatever its name is. */
const source = () => process.env.UPDATE_URL || (BRAND.repo ? `https://raw.githubusercontent.com/${BRAND.repo}/HEAD/package.json` : "");
const EVERY = 12 * 60 * 60 * 1000;
const state = singleton("update", () => ({ latest: null as string | null, next: 0 }));

/** True if `a` is a later release than `b`. Anything that is not like 1.2.3 never counts as newer. */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim())?.slice(1).map(Number);
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Asks at most twice a day and sends nothing about this copy. */
export async function checkUpdate(now = Date.now()): Promise<{ available: boolean; current: string; latest: string | null }> {
  const url = source();
  if (!url || !getConfig().settings.updateCheck) return { available: !!url, current: pkg.version, latest: null };
  if (now >= state.next) {
    state.next = now + 60 * 60 * 1000;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
      const version = res.ok ? ((await res.json()) as { version?: unknown }).version : null;
      if (typeof version === "string") {
        state.latest = version;
        state.next = now + EVERY;
      }
    } catch {
      // Offline is normal for a private machine. Try again later.
    }
  }
  return { available: true, current: pkg.version, latest: state.latest && isNewer(state.latest, pkg.version) ? state.latest : null };
}
