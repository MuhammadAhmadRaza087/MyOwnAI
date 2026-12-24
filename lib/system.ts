import fs from "node:fs";
import os from "node:os";
import { MODELS_DIR } from "./env";
import type { Fit } from "./types";

const GB = 1024 ** 3;

/** Total RAM this app can really use: the machine, or the container limit if that is lower. */
export function totalRam(): number {
  const machine = os.totalmem();
  try {
    const limit = Number(fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8"));
    if (limit > 0 && limit < machine) return limit;
  } catch {
    // Not Linux, or no limit set.
  }
  return machine;
}

export function freeDisk(): number {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const s = fs.statfsSync(MODELS_DIR);
  return s.bavail * s.bsize;
}

/** A "12 GB" machine reports about 11.6 GB, so allow 7% before calling it too small. */
export function fitFor(ramBytes: number, minGb: number, recommendedGb: number): Fit {
  const gb = (ramBytes / GB) * 1.07;
  return gb >= recommendedGb ? "best" : gb >= minGb ? "tight" : "low";
}
