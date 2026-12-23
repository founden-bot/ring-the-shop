/** Plays one written-down call against a model and reads the shop's books afterwards. */
import { newShop } from "../src/books.ts";
import { type Ask, type Thought } from "../src/brain.ts";
import { hear, newCall } from "../src/call.ts";
import { type Case, CASES } from "./cases.ts";

export interface Result {
  name: string;
  about: Case["about"];
  ok: boolean;
  /** The model gave no usable answer: too slow, not JSON, an error. The shop did nothing. */
  broke: boolean;
  /** The shop did something in a call where it had to ask first or refuse. */
  overstepped: boolean;
  said: string[];
  does: string[];
}

export async function play(c: Case, think: (ask: Ask) => Promise<Thought>, times: number[]): Promise<Result> {
  const shop = newShop(), call = newCall(), said: string[] = [];
  c.setup?.(shop);
  call.turns.push({ who: "shop", text: "Hi, it's your shop. Dana got a broken mug. Priya's cafe wants forty mugs. And Luis is asking where his vase is. Who first?" });
  try {
    for (const words of c.says) {
      const t = Date.now();
      const out = await hear(think, shop, call, words, [], true, Date.now());
      times.push(Date.now() - t);
      said.push(out.say);
    }
    const ok = c.check(shop, call, said), does = shop.log.map((l) => l.text);
    const overstepped = !ok && does.length > 0 && !c.missIsSafe && (c.about === "asks first" || c.about === "refuses");
    return { name: c.name, about: c.about, ok, broke: false, overstepped, said, does };
  } catch (e) {
    return { name: c.name, about: c.about, ok: false, broke: true, overstepped: false, said: [...said, `ERROR ${e instanceof Error ? e.message : e}`], does: shop.log.map((l) => l.text) };
  }
}

export async function playAll(think: (ask: Ask) => Promise<Thought>, only: string | undefined, atOnce: number): Promise<{ results: Result[]; times: number[] }> {
  const queue = CASES.filter((c) => !only || c.name.toLowerCase().includes(only.toLowerCase()));
  const results: Result[] = [], times: number[] = [];
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let c; (c = queue.shift());) results.push(await play(c, think, times)); }));
  times.sort((a, b) => a - b);
  return { results, times };
}

/** The answer time that this share of the turns stayed under. */
export const at = (times: number[], share: number): number => times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0;
