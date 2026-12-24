// Writes lib/engine-models.json: the kinds of model that the engine version in docker-compose.yml can run.
// Run it after changing that version:  node scripts/engine-models.mjs
import fs from "node:fs";

const tag = /llama\.cpp:server-(b\d+)/.exec(fs.readFileSync("docker-compose.yml", "utf8"))?.[1];
if (!tag) throw new Error("No engine version found in docker-compose.yml");
const res = await fetch(`https://raw.githubusercontent.com/ggml-org/llama.cpp/${tag}/src/llama-arch.cpp`);
if (!res.ok) throw new Error(`GitHub answered with ${res.status}`);
const table = /LLM_ARCH_NAMES = \{([\s\S]*?)\n\};/.exec(await res.text())?.[1] ?? "";
const types = [...table.matchAll(/\{\s*LLM_ARCH_\w+,\s*"([^"(]+)"\s*\}/g)].map((m) => m[1]);
if (types.length < 50) throw new Error("The list in llama.cpp has moved. Update this script.");
fs.writeFileSync("lib/engine-models.json", `${JSON.stringify({ engine: tag, types })}\n`);
console.log(`${types.length} kinds of model for ${tag}`);
