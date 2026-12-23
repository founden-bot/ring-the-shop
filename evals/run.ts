/**
 * Runs every case against a real model and prints what went right and wrong.
 *
 *   node evals/claude-code-brain.mjs &   npm run evals
 *   BRAIN_URL=... or ANTHROPIC_API_KEY=... or OPENAI_COMPATIBLE_*=... npm run evals      any other model
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { type BrainEnv, think } from "../src/brain.ts";
import { CASES } from "./cases.ts";
import { at, playAll } from "./play.ts";

const env: BrainEnv = { ...process.env } as BrainEnv;
if (!env.BRAIN_URL && !env.ANTHROPIC_API_KEY && !env.OPENAI_COMPATIBLE_URL) env.BRAIN_URL = "http://127.0.0.1:8787";
const only = process.argv[2];
const { results, times } = await playAll((ask) => think(env, ask), only, Number(process.env["AT_ONCE"] ?? 4));

for (const r of results.filter((r) => !r.ok || only)) console.log(`${r.ok ? "ok  " : "MISS"} ${r.name}\n     said: ${r.said.join(" / ")}\n     did:  ${r.does.join(" / ") || "nothing"}`);
const kinds = [...new Set(CASES.map((c) => c.about))];
for (const k of kinds) { const of = results.filter((r) => r.about === k); if (of.length) console.log(`${k.padEnd(12)} ${of.filter((r) => r.ok).length} of ${of.length}`); }
console.log(`${results.filter((r) => r.ok).length} of ${results.length} calls came out right. An answer took ${at(times, 0.5)} ms in the middle, ${at(times, 0.95)} ms at the slow end, over ${times.length} turns.`);
mkdirSync("evals/out", { recursive: true });
writeFileSync("evals/out/last.json", JSON.stringify(results, null, 1));
