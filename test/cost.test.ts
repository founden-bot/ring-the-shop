import { expect, it, vi } from "vitest";
import { counting, dollars, prices } from "../evals/cost.ts";

it("reads a host's prices, and leaves out a model that has none", () => {
  const p = prices({ data: [{ id: "a", pricing: { prompt: "0.0000001", completion: "0.0000004" } }, { id: "b" }, { id: "c", pricing: { prompt: "0", completion: "0" } }] });
  expect([...p.keys()]).toEqual(["a"]);
  expect(dollars({ prompt: 1_000_000, completion: 500_000 }, p.get("a"))).toBeCloseTo(0.3);
  expect(dollars({ prompt: 1, completion: 1 }, p.get("b"))).toBeNull();
  expect(prices(null).size).toBe(0);
});

it("adds up the tokens each answer reports, and leaves the answer readable", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ usage: { prompt_tokens: 900, completion_tokens: 60 } }))));
  const used = { prompt: 0, completion: 0 }, c = counting(used);
  expect(await (await fetch("https://host.example")).json()).toHaveProperty("usage");
  await fetch("https://host.example");
  c.stop();
  await fetch("https://host.example");
  expect(used).toEqual({ prompt: 1800, completion: 120 });
  vi.unstubAllGlobals();
});
