/**
 * Runs every case against a real model and prints what went right and wrong.
 *
 *   node evals/claude-code-brain.mjs &   npm run evals
 *   BRAIN_URL=... or ANTHROPIC_API_KEY=... or OPENAI_COMPATIBLE_*=... npm run evals      any other model
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { newShop } from "../src/books.ts";
import { type BrainEnv, think } from "../src/brain.ts";
import { hear, newCall } from "../src/call.ts";
import { CASES } from "./cases.ts";

const env: BrainEnv = { ...process.env } as BrainEnv;
if (!env.BRAIN_URL && !env.ANTHROPIC_API_KEY && !env.OPENAI_COMPATIBLE_URL) env.BRAIN_URL = "http://127.0.0.1:8787";
const only = process.argv[2];
const AT_ONCE = Number(process.env["AT_ONCE"] ?? 4);
const times: number[] = [];

async function run(c: (typeof CASES)[number]) {
  const shop = newShop(), call = newCall(), said: string[] = [];
  c.setup?.(shop);
  call.turns.push({ who: "shop", text: "Hi, it's your shop. Dana got a broken mug. Priya's cafe wants forty mugs. And Luis is asking where his vase is. Who first?" });
  try {
    for (const words of c.says) {
      const t = Date.now();
      const out = await hear((ask) => think(env, ask), shop, call, words, [], true, Date.now());
      times.push(Date.now() - t);
      said.push(out.say);
    }
    return { name: c.name, about: c.about, ok: c.check(shop, call, said), said, does: shop.log.map((l) => l.text) };
  } catch (e) {
    return { name: c.name, about: c.about, ok: false, said: [...said, `ERROR ${e instanceof Error ? e.message : e}`], does: [] };
  }
}

const queue = CASES.filter((c) => !only || c.name.toLowerCase().includes(only.toLowerCase()));
const results: Awaited<ReturnType<typeof run>>[] = [];
await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let c; (c = queue.shift());) results.push(await run(c)); }));

for (const r of results.filter((r) => !r.ok || only)) console.log(`${r.ok ? "ok  " : "MISS"} ${r.name}\n     said: ${r.said.join(" / ")}\n     did:  ${r.does.join(" / ") || "nothing"}`);
const kinds = [...new Set(CASES.map((c) => c.about))];
for (const k of kinds) { const of = results.filter((r) => r.about === k); if (of.length) console.log(`${k.padEnd(12)} ${of.filter((r) => r.ok).length} of ${of.length}`); }
times.sort((a, b) => a - b);
console.log(`${results.filter((r) => r.ok).length} of ${results.length} calls came out right. An answer took ${times[Math.floor(times.length / 2)]} ms in the middle, ${times[Math.floor(times.length * 0.95)]} ms at the slow end, over ${times.length} turns.`);
mkdirSync("evals/out", { recursive: true });
writeFileSync("evals/out/last.json", JSON.stringify(results, null, 1));
