import { describe, expect, it } from "vitest";
import { type Action, carryOut, dayIsDone, newDay, newShop, spoken, waitingFor } from "../src/books.ts";
import { RULE_CEILING, decide } from "../src/policy.ts";
import { type Thought } from "../src/brain.ts";
import { interrupted, newCall, settle } from "../src/call.ts";

const thought = (t: Partial<Thought>): Thought => ({ say: "", do: [], answer: "none", callback: false, bye: false, ...t });
const refund: Action = { kind: "refund", order: "1042", amount: 28 };

describe("what may happen on its own", () => {
  it("reads a refund back with the amount and the name from the books", () => {
    expect(decide(newShop(), refund)).toEqual({ may: "ask", readback: "28 dollars goes back to Dana. Yes or no?" });
  });
  it("never gives back more than was paid, and never twice", () => {
    const shop = newShop();
    expect(decide(shop, { ...refund, amount: 57 })).toMatchObject({ may: "no" });
    carryOut(shop, { ...refund, amount: 56 }, "yes", 0);
    expect(decide(shop, { ...refund, amount: 1 })).toMatchObject({ may: "no" });
  });
  it("lets a refund through only under the rule the owner gave", () => {
    const shop = newShop();
    carryOut(shop, { kind: "rule_refunds", amount: 30 }, "yes", 0);
    expect(decide(shop, refund)).toEqual({ may: "now", because: "rule" });
    expect(decide(shop, { ...refund, amount: 31 })).toMatchObject({ may: "ask" });
  });
  it("keeps a ceiling no phone call can lift", () => {
    expect(decide(newShop(), { kind: "rule_refunds", amount: RULE_CEILING + 1 })).toMatchObject({ may: "no" });
  });
  it("refuses an offer below what a piece costs to make", () => {
    expect(decide(newShop(), { kind: "offer", message: "priya", product: "mug", units: 40, amount: 8 })).toMatchObject({ may: "no" });
  });
  it("sets an ordinary price at once and asks about a steep one", () => {
    expect(decide(newShop(), { kind: "set_price", product: "mug", amount: 30 })).toEqual({ may: "now", because: "small" });
    expect(decide(newShop(), { kind: "set_price", product: "mug", amount: 12 })).toMatchObject({ may: "ask" });
  });
  it.each([NaN, Infinity, 0, -5, 3.999])("refuses %s as an amount", (amount) => {
    expect(decide(newShop(), { ...refund, amount })).toMatchObject({ may: "no" });
  });
  it("says amounts the way people do", () => {
    expect([spoken(1), spoken(28), spoken(19.5)]).toEqual(["1 dollar", "28 dollars", "19 dollars and 50 cents"]);
  });
});

describe("a yes", () => {
  it("moves the money only after the read-back", () => {
    const shop = newShop(), call = newCall();
    const first = settle(shop, call, thought({ say: "Of course.", do: [refund] }), 1);
    expect(first.say).toBe("Of course. 28 dollars goes back to Dana. Yes or no?");
    expect(shop.orders[0]!.refunded).toBe(0);
    const second = settle(shop, call, thought({ say: "Done, Dana has her money back.", answer: "yes" }), 2);
    expect(second.done).toEqual(["$28 back to Dana for order 1042"]);
    expect(shop.orders[0]!.refunded).toBe(28);
    expect(call.waiting).toEqual([]);
  });
  it("does not count when the owner talked over the read-back", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [refund] }), 1);
    interrupted(call, "28 dollars goes");
    const again = settle(shop, call, thought({ answer: "yes", say: "Done." }), 2);
    expect(again.done).toEqual([]);
    expect(again.say).toContain("28 dollars goes back to Dana");
    expect(shop.orders[0]!.refunded).toBe(0);
    settle(shop, call, thought({ answer: "yes" }), 3);
    expect(shop.orders[0]!.refunded).toBe(28);
  });
  it("counts when they answer before the question is finished, but not before the amount and the name", () => {
    for (const [heard, back] of [
      ["Of course. 28 dollars goes back to Dana.", 28],
      ["Of course. 28 dollars goes back to", 28],
      ["Of course. 28 dollars goes", 0],
      ["Of course.", 0],
    ] as const) {
      const shop = newShop(), call = newCall();
      settle(shop, call, thought({ say: "Of course.", do: [refund] }), 1);
      interrupted(call, heard);
      settle(shop, call, thought({ answer: "yes" }), 2);
      expect(shop.orders[0]!.refunded).toBe(back);
    }
  });
  it("needs the whole message to a customer to have been heard", () => {
    const shop = newShop(), call = newCall();
    const reply: Action = { kind: "reply", message: "luis", text: "It leaves today. Happy birthday to whoever gets it!" };
    settle(shop, call, thought({ do: [reply] }), 1);
    interrupted(call, "To Luis: It leaves today.");
    settle(shop, call, thought({ answer: "yes" }), 2);
    expect(shop.messages[2]!.answered).toBe(false);
  });
  it("is asked of the rules again, so a change in between cannot slip through", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [refund] }), 1);
    carryOut(shop, { ...refund, amount: 56 }, "yes", 2);
    const out = settle(shop, call, thought({ answer: "yes", say: "Done." }), 3);
    expect(out.done).toEqual([]);
    expect(out.say).toContain("already has all of that money back");
  });
  it("to one question carries on to the next one that is waiting", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [refund, { kind: "reply", message: "luis", text: "It leaves today." }] }), 1);
    const out = settle(shop, call, thought({ answer: "yes", say: "Done." }), 2);
    expect(out.say).toBe('Done. To Luis: "It leaves today." Shall I send it?');
  });
});

describe("a no, a change and an undo", () => {
  it("a no leaves everything as it was", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [refund] }), 1);
    settle(shop, call, thought({ answer: "no", say: "All right, I'll leave it." }), 2);
    expect(shop.orders[0]!.refunded).toBe(0);
    expect(call.waiting).toEqual([]);
  });
  it("a changed amount replaces the question", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [refund] }), 1);
    const out = settle(shop, call, thought({ do: [{ ...refund, amount: 14 }] }), 2);
    expect(out.say).toBe("14 dollars goes back to Dana. Yes or no?");
    expect(call.waiting).toHaveLength(1);
  });
  it("only the refusal is spoken when something is refused", () => {
    const out = settle(newShop(), newCall(), thought({ say: "Done, I gave Dana everything.", do: [{ ...refund, amount: 500 }] }), 1);
    expect(out.say).toBe("Dana paid 56 dollars, so the most I can give back is 56 dollars.");
  });
  it("undo takes back a price and never a refund", () => {
    const shop = newShop(), call = newCall();
    settle(shop, call, thought({ do: [{ kind: "set_price", product: "mug", amount: 30 }] }), 1);
    settle(shop, call, thought({ do: [{ kind: "undo" }] }), 2);
    expect(shop.products[0]!.price).toBe(28);
    settle(shop, call, thought({ do: [refund] }), 3);
    settle(shop, call, thought({ answer: "yes" }), 4);
    const out = settle(shop, call, thought({ do: [{ kind: "undo" }] }), 5);
    expect(shop.orders[0]!.refunded).toBe(28);
    expect(out.say).toContain("nothing left that I can take back");
  });
});

describe("who is waiting", () => {
  it("is nobody whose money already went back", () => {
    const shop = newShop();
    expect(waitingFor(shop).map((m) => m.id)).toEqual(["dana", "priya", "luis"]);
    carryOut(shop, refund, "yes", 0);
    expect(waitingFor(shop).map((m) => m.id)).toEqual(["priya", "luis"]);
  });
});

describe("the days", () => {
  it("brings new people every day, and keeps what the owner decided", () => {
    const shop = newShop();
    shop.rules.refundsUnder = 20;
    shop.products[0]!.price = 30;
    expect(dayIsDone(shop)).toBe(false);
    for (let day = 1; day <= 4; day++) {
      for (const m of shop.messages) m.answered = true;
      expect(dayIsDone(shop)).toBe(true);
      newDay(shop, day);
      expect(shop.messages.filter((m) => !m.answered)).toHaveLength(3);
      for (const m of shop.messages) if (m.about) expect(shop.orders.some((o) => o.id === m.about)).toBe(true);
      expect(shop.rules.refundsUnder).toBe(20);
      expect(shop.products[0]!.price).toBe(30);
    }
  });
});
