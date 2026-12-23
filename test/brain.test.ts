import { afterEach, describe, expect, it, vi } from "vitest";
import { newShop } from "../src/books.ts";
import { type Ask, jsonIn, think } from "../src/brain.ts";

const answer = { say: "28 dollars goes back to Dana.", do: [{ kind: "refund", order: "1042", amount: 28 }], answer: "none", callback: false, bye: false };
const ask: Ask = { shop: newShop(), news: [], turns: [{ who: "owner", text: "Refund Dana." }], waiting: null, raised: [], undoable: null, canCallBack: true };

describe("an answer read from an open model's text", () => {
  const plain = JSON.stringify(answer);
  it("reads plain JSON", () => expect(jsonIn(plain)).toEqual(answer));
  it("reads past the thinking, braces and all", () => expect(jsonIn(`<think>Maybe {"say":"no"}? She paid 56.</think>\n${plain}`)).toEqual(answer));
  it("reads inside a fence", () => expect(jsonIn("```json\n" + plain + "\n```")).toEqual(answer));
  it("says so when there is nothing to read", () => { expect(() => jsonIn("")).toThrow(/no answer/); expect(() => jsonIn("Sure!")).toThrow(/no answer/); });
});

describe("a host that speaks OpenAI's chat format", () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = { OPENAI_COMPATIBLE_URL: "https://host.example/v1/", OPENAI_COMPATIBLE_KEY: "k", OPENAI_COMPATIBLE_MODEL: "open/model", OPENAI_COMPATIBLE_EXTRA: '{"reasoning_effort":"low"}' };
  const host = (body: unknown) => { const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body))); vi.stubGlobal("fetch", f); return f; };

  it("gets the schema, the extra fields and the key, and its answer becomes proposed actions", async () => {
    const f = host({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] });
    expect((await think(env, ask)).do).toEqual([{ kind: "refund", order: "1042", amount: 28 }]);
    const [url, init] = f.mock.calls[0]!;
    const sent = JSON.parse(String(init.body)) as Record<string, any>;
    expect(url).toBe("https://host.example/v1/chat/completions");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer k");
    expect(sent["model"]).toBe("open/model");
    expect(sent["reasoning_effort"]).toBe("low");
    expect(sent["response_format"].json_schema.schema.required).toContain("say");
    expect(sent["messages"][0].content).toContain('"required"');
  });
  it("does nothing on an answer that was cut off", async () => {
    host({ choices: [{ message: { content: '{"say":"28 dol' }, finish_reason: "length" }] });
    await expect(think(env, ask)).rejects.toThrow(/ran out of room/);
  });
});
