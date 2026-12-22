/**
 * What the agent may do on its own, what it reads back first, and what it refuses.
 *
 * The model proposes; this file decides. It is plain code on purpose: the line between "do it" and "ask me first" is
 * where money leaves the shop, and it has to come out the same on every call. The owner can move that line by voice
 * (`rule_refunds`, `rule_replies`), up to a ceiling no phone call can lift.
 */
import { type Action, type Shop, message, offerTo, order, product, spoken } from "./books.ts";

export type Verdict =
  /** Do it now. `because` says what allowed it. */
  | { may: "now"; because: "rule" | "small" }
  /** Read this sentence back, and do it only on a clear yes. */
  | { may: "ask"; readback: string }
  /** Never, and this is what to tell the owner. */
  | { may: "no"; why: string };

/** The most a spoken rule can let through. A stolen phone or a misheard number must not open the till. */
export const RULE_CEILING = 50;
export const REPLY_LENGTH = 300;

const now = (because: "rule" | "small" = "small"): Verdict => ({ may: "now", because });
const ask = (readback: string): Verdict => ({ may: "ask", readback });
const no = (why: string): Verdict => ({ may: "no", why });

const amountIsReal = (n: number): boolean => Number.isFinite(n) && n > 0 && n < 100_000 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export function decide(shop: Shop, a: Action): Verdict {
  switch (a.kind) {
    case "set_price": {
      const p = product(shop, a.product);
      if (!p) return no("I don't have that piece in the shop.");
      if (!amountIsReal(a.amount)) return no("I didn't catch a price I can use.");
      if (a.amount < p.cost) return ask(`${spoken(a.amount)} is less than the ${spoken(p.cost)} the ${p.name.toLowerCase()} costs you to make. Set it anyway?`);
      if (Math.abs(a.amount - p.price) / p.price > 0.3) return ask(`That takes the ${p.name.toLowerCase()} from ${spoken(p.price)} to ${spoken(a.amount)}. Shall I?`);
      return now();
    }
    case "set_stock":
      if (!product(shop, a.product)) return no("I don't have that piece in the shop.");
      return Number.isInteger(a.units) && a.units >= 0 && a.units <= 9_999 ? now() : no("I didn't catch how many there are.");
    case "banner":
      return a.text.trim() && a.text.length <= 140 ? now() : no("That line is too long for the top of the shop. Give me a shorter one.");
    case "mark_shipped": {
      const o = order(shop, a.order);
      if (!o) return no("I can't find that order.");
      return o.state === "to ship" ? now() : no(`${o.customer}'s order already left.`);
    }
    case "reply": {
      const m = message(shop, a.message);
      if (!m) return no("I can't find that message.");
      if (!a.text.trim() || a.text.length > REPLY_LENGTH) return no("That answer is too long to read back to you. Let's make it shorter.");
      return shop.rules.repliesWithoutAsking ? now("rule") : ask(`To ${m.from}: "${a.text}" Shall I send it?`);
    }
    case "refund": {
      const o = order(shop, a.order);
      if (!o) return no("I can't find that order.");
      if (!amountIsReal(a.amount)) return no("I didn't catch how much to give back.");
      const left = o.paid - o.refunded;
      if (left <= 0) return no(`${o.customer} already has all of that money back.`);
      if (a.amount > left) return no(`${o.customer} paid ${spoken(o.paid)}, so the most I can give back is ${spoken(left)}.`);
      if (a.amount <= shop.rules.refundsUnder) return now("rule");
      return ask(`${spoken(a.amount)} goes back to ${o.customer}. Yes or no?`);
    }
    case "offer": {
      const m = message(shop, a.message);
      const p = product(shop, a.product);
      if (!m || !p) return no("I'm not sure who or what that offer is for.");
      if (!Number.isInteger(a.units) || a.units < 1 || a.units > 5_000) return no("I didn't catch how many pieces.");
      if (!amountIsReal(a.amount)) return no("I didn't catch the price for each one.");
      if (a.amount < p.cost) return no(`At ${spoken(a.amount)} each you'd lose money. One costs you ${spoken(p.cost)} to make.`);
      return ask(`I'll offer ${m.from} ${a.units} at ${spoken(a.amount)} each, ${spoken(a.units * a.amount)} in total. Shall I send it?`);
    }
    case "confirm_offer": {
      const o = offerTo(shop, a.message);
      if (!o) return no("There is no offer out to them yet.");
      if (o.state === "sent") return no(`${o.to} hasn't answered the offer yet.`);
      if (o.state === "confirmed") return no(`${o.to}'s order is already confirmed.`);
      return ask(`I'll confirm ${o.units} for ${o.to} at ${spoken(o.units * o.unitPrice)}. Yes?`);
    }
    case "discount_code":
      if (!/^[A-Za-z0-9]{3,16}$/.test(a.text)) return no("I need one short word for the code.");
      if (!Number.isInteger(a.percent) || a.percent < 1 || a.percent > 70) return no("I can make a code for one to seventy percent off.");
      return a.percent > 20 ? ask(`A code for ${a.percent} percent off, for anyone who has it. Shall I make it?`) : now();
    case "close_shop":
      return shop.open ? ask("Nobody can order while the shop is closed. Close it now?") : no("The shop is already closed.");
    case "open_shop":
      return shop.open ? no("The shop is already open.") : now();
    case "rule_refunds":
      if (a.amount === 0) return now();
      if (!amountIsReal(a.amount)) return no("I didn't catch the amount for that rule.");
      if (a.amount > RULE_CEILING) return no(`By phone I can go up to ${spoken(RULE_CEILING)}. Above that I'll always ask you.`);
      return ask(`From now on, refunds up to ${spoken(a.amount)} go out without asking you. Is that right?`);
    case "rule_replies":
      return a.on ? ask("From now on I answer customers without reading it to you first. Is that right?") : now();
    case "undo":
      return now();
  }
}

/** What can be taken back with one word. Money that left and words a customer has read cannot. */
export const canUndo = (a: Action): boolean => !["reply", "refund", "offer", "confirm_offer", "undo"].includes(a.kind);
