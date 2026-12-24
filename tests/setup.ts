import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

// Every test file gets its own data folder. Nothing touches the real one.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mol-test-"));
process.env.DATA_DIR = dir;
process.env.ENGINE_URL = "http://127.0.0.1:9";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
