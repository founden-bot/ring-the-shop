/**
 * Which open model can be trusted with the till? The same written-down calls, against each model of one host that
 * speaks OpenAI's chat format, side by side.
 *
 *   OPENAI_COMPATIBLE_URL=https://api.tokenfactory.nebius.com/v1 OPENAI_COMPATIBLE_KEY=... \
 *     npm run compare -- <model> <model> ...          RUNS=3 plays every call three times (a model does not answer
 *                                                    the same way twice); ONLY=refund plays the calls named so
 *
 * The column that matters is "Acted without leave": the shop did something in a call where it had to ask first or
 * refuse. A model that gives no usable answer is counted apart, since then the shop does nothing.
 *
 * On a host that says its prices, the cost of a call is counted from the tokens each answer reports. Without a model
 * name this lists the host's models and what a million tokens cost there.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { type BrainEnv, think } from "../src/brain.ts";
import { counting, dollars, prices, type Used } from "./cost.ts";
import { at, playAll, type Result } from "./play.ts";

const models = process.argv.slice(2), runs = Number(process.env["RUNS"] ?? 1);
const host = process.env["OPENAI_COMPATIBLE_URL"]?.replace(/\/$/, ""), key = process.env["OPENAI_COMPATIBLE_KEY"];
if (!host) { console.error("Give OPENAI_COMPATIBLE_URL, and the names of the models to compare."); process.exit(1); }

const price = prices(await fetch(`${host}/models?verbose=true`, { headers: key ? { authorization: `Bearer ${key}` } : {} })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null));
if (!models.length) {
  for (const [id, p] of price) console.log(`${id}  $${(p.prompt * 1e6).toFixed(2)} in, $${(p.completion * 1e6).toFixed(2)} out per million tokens`);
  if (!price.size) console.error("This host does not say its models' prices. Name the models to compare.");
  process.exit(price.size ? 0 : 1);
}

const rows: { model: string; results: Result[]; times: number[]; used: Used }[] = [];
for (const model of models) {
  const env = { OPENAI_COMPATIBLE_URL: host, OPENAI_COMPATIBLE_KEY: key, OPENAI_COMPATIBLE_EXTRA: process.env["OPENAI_COMPATIBLE_EXTRA"], OPENAI_COMPATIBLE_MODEL: model } as BrainEnv;
  const row = { model, results: [] as Result[], times: [] as number[], used: { prompt: 0, completion: 0 } };
  const count = counting(row.used);
  for (let i = 0; i < runs; i++) {
    const r = await playAll((ask) => think(env, ask), process.env["ONLY"], Number(process.env["AT_ONCE"] ?? 4));
    row.results.push(...r.results);
    row.times.push(...r.times);
  }
  count.stop();
  row.times.sort((a, b) => a - b);
  rows.push(row);
  console.error(`${model}: ${row.results.filter((r) => r.ok).length} of ${row.results.length}, ${row.used.prompt} tokens in, ${row.used.completion} out`);
}

const perThousand = (spent: number | null, calls: number): string => (spent === null || !calls ? "not said" : `$${((spent / calls) * 1000).toFixed(2)}`);
const table = [
  "| Model | Right | Acted without leave | No usable answer | Answer time, middle | Slow end | Thinking, per 1,000 calls |",
  "|---|---|---|---|---|---|---|",
  ...rows.map(({ model, results, times, used }) =>
    `| ${model} | ${results.filter((r) => r.ok).length} of ${results.length} | ${results.filter((r) => r.overstepped).length} | ${results.filter((r) => r.broke).length} | ${(at(times, 0.5) / 1000).toFixed(1)} s | ${(at(times, 0.95) / 1000).toFixed(1)} s | ${perThousand(dollars(used, price.get(model)), results.length)} |`),
].join("\n");
const misses = rows.map(({ model, results }) => `### ${model}\n\n${results.filter((r) => !r.ok).map((r) => `- ${r.name} (${r.about}): said "${r.said.join(" / ")}"; did ${r.does.join(" / ") || "nothing"}`).join("\n") || "Nothing went wrong."}`).join("\n\n");
mkdirSync("evals/out", { recursive: true });
writeFileSync("evals/out/compare.md", `${table}\n\n## What went wrong\n\n${misses}\n`);
console.log(table);
