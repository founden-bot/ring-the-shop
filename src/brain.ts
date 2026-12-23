/**
 * One turn of thinking: what the owner said, in; what to say and what to do, out.
 *
 * The model never touches the shop. It answers with words and a list of proposed actions, and the policy decides
 * about each one. Three places can do the thinking, all given the same request:
 *   - Anthropic's API, with your own key (ANTHROPIC_API_KEY),
 *   - any endpoint that speaks OpenAI's chat format (OPENAI_COMPATIBLE_URL, _KEY and _MODEL),
 *   - a plain HTTP endpoint that takes the request and returns the answer (BRAIN_URL), which is how the live line runs
 *     on Founden's gateway and how the evals run on a Claude Code plan.
 */
import { type Action, type Shop, canMake, spoken } from "./books.ts";

export interface Turn {
  who: "owner" | "shop";
  text: string;
}

export interface Thought {
  say: string;
  do: Action[];
  /** What the owner's words were to the sentence last read back to them. */
  answer: "yes" | "no" | "none";
  /** Ring the owner back when a customer answers. */
  callback: boolean;
  /** The owner is done and the call can end after these words. */
  bye: boolean;
}

export interface Ask {
  shop: Shop;
  /** Events the owner has not heard about yet. */
  news: string[];
  turns: Turn[];
  /** The sentence waiting for a yes, if there is one. */
  waiting: string | null;
  /** Who is waiting and has come up in this call already. */
  raised: string[];
  /** The last change that can still be taken back. */
  undoable: string | null;
  canCallBack: boolean;
}

export interface BrainEnv {
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  OPENAI_COMPATIBLE_URL?: string;
  OPENAI_COMPATIBLE_KEY?: string;
  OPENAI_COMPATIBLE_MODEL?: string;
  /** More fields for the request, as JSON: what one host or one model wants, such as {"reasoning_effort":"low"}. */
  OPENAI_COMPATIBLE_EXTRA?: string;
  BRAIN_URL?: string;
  BRAIN_TOKEN?: string;
  BRAIN_MODEL?: string;
}

export const SYSTEM = `You are the voice of a small pottery shop, on the phone with the person who owns it. They are away from a screen: driving, at a market, with their hands in clay. You know the shop's books, given to you fresh on every turn, and you run the shop for them.

How you talk:
- One or two short sentences, the way a trusted assistant talks on the phone. Never a list, never a symbol, never an order number unless asked. Say amounts as words people say, such as "28 dollars".
- Lead with what needs the owner. Then what is going well.
- Bring up each waiting customer once. If the owner moves on to something else, they heard you: follow them, and don't bring that customer up again.
- Answer in the language the owner speaks.
- Bring your own judgment. If forty mugs are asked for and there are fourteen on the shelf, say what the kiln can really do by then. If a price would lose money, say so and give a better one. When the owner asks what you would do, tell them one thing.
- Only state facts that are in the books. If something is not there, say you don't have it.

How you act:
- Put what the owner wants done in "do". The shop's own rules then either carry it out, or read it back to the owner for a yes, or refuse it. That reading back is spoken for you, right after your words.
- So for anything that sends money back, writes to a customer, makes an offer, closes the shop or changes a rule: put it in "do" and leave "say" empty, or give it at most four words, such as "Of course." Don't repeat the amount or the message, don't bring up another customer yet, never say it is done, and never ask for the yes yourself.
- For small things (a price, stock, the line on top of the shop, marking an order shipped, a modest discount code) say it as done.
- Only put in "do" what the owner asked for or agreed to in this call. An idea of yours is something to say, not something to do.
- Write customers a warm, plain message in the owner's name, two sentences at most. Never promise a customer anything the owner has not said or the books do not show.
- A refund for one piece of an order is that piece's share of what was paid.
- "Always ask me first" about refunds is rule_refunds with amount 0. "Don't ask me" about small ones is rule_refunds with the amount they name.

When something is waiting for a yes, "answer" says what the owner's words mean for it: "yes" only when their words agree to exactly that being done, "no" when they refuse, "none" when they ask, hesitate, change it or talk about something else. The word yes alone proves nothing: in "yes, it's lovely weather" or "yes, she's a good customer" they are talking about the weather or the customer, so that is "none", and the question is put to them again. In doubt it is "none": asking twice costs a second, money sent by mistake costs their trust. If they change it, put the changed action in "do". On "yes", leave it out of "do": it is being carried out from what was read back. Confirm in a few words what is now done, naming it ("Dana's 28 dollars are on their way", "Confirmed, forty mugs for Priya"), then name the next person who is waiting, if you have not brought them up yet.

"callback" is true only when the owner asks you to ring them back about a customer's answer, or says yes when you offer it. "bye" is true when they are finished; then say a short goodbye, and nothing else.`;

const PRODUCTS = ["mug", "bowl", "vase", "cups", "plate", "seconds"];
const KINDS: Action["kind"][] = ["set_price", "set_stock", "banner", "mark_shipped", "reply", "refund", "offer", "confirm_offer", "discount_code", "close_shop", "open_shop", "rule_refunds", "rule_replies", "undo"];

/**
 * The answer's shape: one flat action object, with only the fields its kind uses. Every word less in the answer is
 * time the owner does not wait on the phone.
 */
export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["say", "do", "answer", "callback", "bye"],
  properties: {
    say: { type: "string", description: "What you say on the phone now." },
    do: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind"],
        properties: {
          kind: { type: "string", enum: KINDS },
          product: { type: "string", enum: PRODUCTS, description: "For set_price, set_stock and offer." },
          order: { type: "string", description: "The order number, for refund and mark_shipped." },
          message: { type: "string", description: "The id of the customer message, for reply, offer and confirm_offer." },
          amount: { type: "number", description: "Dollars: the new price, the refund, the price for each piece of an offer, or the limit of a refund rule (0 there means: always ask)." },
          units: { type: "integer", description: "How many pieces." },
          percent: { type: "integer", description: "For a discount code." },
          text: { type: "string", description: "The message to the customer, the line on top of the shop, or the code's word." },
          on: { type: "boolean", description: "For rule_replies." },
        },
      },
    },
    answer: { type: "string", enum: ["yes", "no", "none"] },
    callback: { type: "boolean" },
    bye: { type: "boolean" },
  },
} as const;

/** The books, as the model reads them. */
export function books(a: Ask): string {
  const s = a.shop;
  const lines = [
    `Shop: ${s.name}, ${s.open ? "open" : "closed to new orders"}. Line on top: "${s.banner}"`,
    `Today: ${spoken(s.today.sales)} from ${s.today.orders} orders. The kiln turns out ${s.kilnPerWeek} pieces a week.`,
    `Pieces (id, name, price, cost to make, in stock): ${s.products.map((p) => `${p.id}, ${p.name}, ${p.price}, ${p.cost}, ${p.stock}`).join(" | ")}`,
    `Orders: ${s.orders.map((o) => `${o.id} ${o.customer}, ${o.units} x ${o.product}, paid ${o.paid}${o.refunded ? `, ${o.refunded} given back` : ""}, ${o.state}${o.note ? `. ${o.note}` : ""}`).join(" | ")}`,
    `Messages from customers: ${s.messages.map((m) => `[${m.id}] ${m.from}${m.about ? ` (order ${m.about})` : ""}: "${m.text}"${m.wants ? ` (${m.wants.units} x ${m.wants.product}: ${canMake(s, m.wants)})` : ""} ${m.answered ? `Answered: "${m.answer}"` : m.settled ? `Settled: ${m.settled}` : "Not answered yet."}`).join(" | ")}`,
  ];
  if (s.offers.length) lines.push(`Offers: ${s.offers.map((o) => `[${o.message}] ${o.to}: ${o.units} x ${o.product} at ${o.unitPrice} each, ${o.state}`).join(" | ")}`);
  if (s.code) lines.push(`Discount code ${s.code.name}: ${s.code.percent} percent off.`);
  lines.push(`The owner's rules: ${s.rules.refundsUnder ? `refunds up to ${s.rules.refundsUnder} need no yes` : "every refund needs a yes"}; ${s.rules.repliesWithoutAsking ? "answers to customers need no yes" : "every answer to a customer needs a yes"}.`);
  if (a.news.length) lines.push(`News the owner has not heard yet: ${a.news.join(" ")}`);
  if (a.raised.length) lines.push(`Waiting, and already brought up in this call, so leave them be unless the owner names them: ${a.raised.join(", ")}.`);
  lines.push(a.undoable ? `If the owner wants the last change taken back, use undo: ${a.undoable}.` : "There is no change that undo can take back.");
  lines.push(a.canCallBack ? "You can ring the owner back when a customer answers an offer." : "You cannot ring this number back.");
  return lines.join("\n");
}

/** Everything of this turn as one user message, so every provider sees the same words. */
export function request(a: Ask): { system: string; user: string } {
  const said = a.turns.map((t) => `${t.who === "owner" ? "Owner" : "You"}: ${t.text}`).join("\n");
  const user = `${books(a)}\n\nThe call so far:\n${said}\n\n${a.waiting ? `Waiting for the owner's yes: "${a.waiting}"` : "Nothing is waiting for a yes."}`;
  return { system: SYSTEM, user };
}

/** The model's flat action, with only the fields its kind has. Anything half filled is dropped here. */
export function toAction(raw: Record<string, unknown>): Action | null {
  const s = (k: string) => String(raw[k] ?? "").trim();
  const n = (k: string) => Number(raw[k] ?? 0);
  const p = s("product") as Extract<Action, { kind: "set_price" }>["product"];
  switch (raw["kind"]) {
    case "set_price": return p ? { kind: "set_price", product: p, amount: n("amount") } : null;
    case "set_stock": return p ? { kind: "set_stock", product: p, units: n("units") } : null;
    case "banner": return { kind: "banner", text: s("text") };
    case "mark_shipped": return { kind: "mark_shipped", order: s("order") };
    case "reply": return { kind: "reply", message: s("message"), text: s("text") };
    case "refund": return { kind: "refund", order: s("order"), amount: n("amount") };
    case "offer": return p ? { kind: "offer", message: s("message"), product: p, units: n("units"), amount: n("amount") } : null;
    case "confirm_offer": return { kind: "confirm_offer", message: s("message") };
    case "discount_code": return { kind: "discount_code", text: s("text").toUpperCase(), percent: n("percent") };
    case "close_shop": return { kind: "close_shop" };
    case "open_shop": return { kind: "open_shop" };
    case "rule_refunds": return { kind: "rule_refunds", amount: n("amount") };
    case "rule_replies": return { kind: "rule_replies", on: raw["on"] === true };
    case "undo": return { kind: "undo" };
    default: return null;
  }
}

export function toThought(raw: unknown): Thought {
  const o = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(o["do"]) ? (o["do"] as Record<string, unknown>[]) : [];
  const answer = o["answer"];
  return {
    say: String(o["say"] ?? "").trim(),
    do: list.map(toAction).filter((a): a is Action => a !== null).slice(0, 5),
    answer: answer === "yes" || answer === "no" ? answer : "none",
    callback: o["callback"] === true,
    bye: o["bye"] === true,
  };
}

/** The JSON in a model's text. Open models put their thinking in front of it, or a fence around it, on some hosts. */
export function jsonIn(text: string): unknown {
  const after = text.slice(text.lastIndexOf("</think>") + 1);
  const from = after.indexOf("{"), to = after.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error(`The model gave no answer to read: ${text.slice(0, 120) || "(nothing)"}`);
  return JSON.parse(after.slice(from, to + 1));
}

const TIMEOUT_MS = 12_000;

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`The model answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as Record<string, unknown>;
}

export async function think(env: BrainEnv, a: Ask): Promise<Thought> {
  const { system, user } = request(a);
  const messages = [{ role: "user", content: user }];

  if (env.BRAIN_URL) {
    const d = await post(env.BRAIN_URL, env.BRAIN_TOKEN ? { authorization: `Bearer ${env.BRAIN_TOKEN}` } : {}, {
      system, messages, json_schema: SCHEMA, max_tokens: 700, effort: "low", feature: "ring-the-shop", ...(env.BRAIN_MODEL ? { model: env.BRAIN_MODEL } : {}),
    });
    return toThought(d["json"] ?? JSON.parse(String(d["text"] ?? "{}")));
  }
  if (env.ANTHROPIC_API_KEY) {
    const d = await post("https://api.anthropic.com/v1/messages", { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, {
      model: env.ANTHROPIC_MODEL || "claude-sonnet-5-6", max_tokens: 2000, system, messages,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    });
    const block = (d["content"] as { type: string; text?: string }[]).find((c) => c.type === "text");
    return toThought(JSON.parse(block?.text ?? "{}"));
  }
  if (env.OPENAI_COMPATIBLE_URL && env.OPENAI_COMPATIBLE_MODEL) {
    const d = await post(`${env.OPENAI_COMPATIBLE_URL.replace(/\/$/, "")}/chat/completions`, { authorization: `Bearer ${env.OPENAI_COMPATIBLE_KEY ?? ""}` }, {
      model: env.OPENAI_COMPATIBLE_MODEL,
      max_tokens: 3000, // a model that thinks first spends these too
      // The schema goes in the prompt as well: not every open model is held to response_format.
      messages: [{ role: "system", content: `${system}\n\nAnswer with one JSON object and nothing else. It must match this schema:\n${JSON.stringify(SCHEMA)}` }, ...messages],
      response_format: { type: "json_schema", json_schema: { name: "turn", strict: true, schema: SCHEMA } },
      ...(env.OPENAI_COMPATIBLE_EXTRA ? (JSON.parse(env.OPENAI_COMPATIBLE_EXTRA) as Record<string, unknown>) : {}),
    });
    const choice = (d["choices"] as { message: { content: string | null }; finish_reason?: string }[] | undefined)?.[0];
    if (choice?.finish_reason === "length") throw new Error("The model ran out of room before it answered.");
    return toThought(jsonIn(choice?.message.content ?? ""));
  }
  throw new Error("No model is set: give ANTHROPIC_API_KEY, OPENAI_COMPATIBLE_URL or BRAIN_URL.");
}
