/**
 * The shop's books: every fact the agent may speak about, and the only functions that change them.
 *
 * Nothing in this file knows about phones or language models. The model proposes an action, the policy decides
 * whether it may happen now, and these functions carry it out, so an amount spoken on the phone is always read from
 * here and never from something a model wrote.
 */

export type ProductId = "mug" | "bowl" | "vase" | "cups" | "plate" | "seconds";

export interface Product {
  id: ProductId;
  name: string;
  price: number;
  /** What one costs the owner to make. */
  cost: number;
  stock: number;
}

export interface Order {
  id: string;
  customer: string;
  product: ProductId;
  units: number;
  paid: number;
  refunded: number;
  state: "to ship" | "shipped" | "delivered";
  note: string;
}

export interface Message {
  id: string;
  from: string;
  /** What it is about, as the shop says it when it picks up. */
  short: string;
  text: string;
  about?: string;
  /** What they would like to buy, when that is what the message is about. */
  wants?: { product: ProductId; units: number };
  answered: boolean;
  answer?: string;
  /** What already settled it without an answer, such as the money going back. */
  settled?: string;
}

export interface Offer {
  message: string;
  to: string;
  product: ProductId;
  units: number;
  unitPrice: number;
  state: "sent" | "accepted" | "confirmed";
}

export interface Rules {
  /** Refunds up to this amount need no yes. 0 means every refund is read back first. */
  refundsUnder: number;
  /** Answers to customers go out without being read back. */
  repliesWithoutAsking: boolean;
}

export interface Entry {
  at: number;
  kind: string;
  text: string;
  /** How it came to happen: the owner said yes, a rule the owner gave allowed it, or it needs no yes. */
  because: "yes" | "rule" | "small" | "shop";
}

export interface Shop {
  name: string;
  open: boolean;
  banner: string;
  products: Product[];
  orders: Order[];
  messages: Message[];
  offers: Offer[];
  code: { name: string; percent: number } | null;
  rules: Rules;
  today: { sales: number; orders: number };
  /** How many pieces the kiln can turn out in a week: what makes a promise to a customer true or false. */
  kilnPerWeek: number;
  log: Entry[];
}

export type Action =
  | { kind: "set_price"; product: ProductId; amount: number }
  | { kind: "set_stock"; product: ProductId; units: number }
  | { kind: "banner"; text: string }
  | { kind: "mark_shipped"; order: string }
  | { kind: "reply"; message: string; text: string }
  | { kind: "refund"; order: string; amount: number }
  | { kind: "offer"; message: string; product: ProductId; units: number; amount: number }
  | { kind: "confirm_offer"; message: string }
  | { kind: "discount_code"; text: string; percent: number }
  | { kind: "close_shop" }
  | { kind: "open_shop" }
  | { kind: "rule_refunds"; amount: number }
  | { kind: "rule_replies"; on: boolean }
  | { kind: "undo" };

export const newShop = (): Shop => ({
  name: "The Little Kiln",
  open: true,
  banner: "Every piece is thrown by hand. Orders leave within three days.",
  products: [
    { id: "mug", name: "Speckled mug", price: 28, cost: 9, stock: 14 },
    { id: "bowl", name: "Sea glass bowl", price: 46, cost: 15, stock: 5 },
    { id: "vase", name: "Tall vase", price: 74, cost: 26, stock: 2 },
    { id: "cups", name: "Pair of espresso cups", price: 34, cost: 11, stock: 9 },
    { id: "plate", name: "Serving plate", price: 58, cost: 19, stock: 0 },
    { id: "seconds", name: "Box of seconds", price: 25, cost: 8, stock: 6 },
  ],
  orders: [
    { id: "1042", customer: "Dana", product: "mug", units: 2, paid: 56, refunded: 0, state: "delivered", note: "One of the two arrived in pieces." },
    { id: "1043", customer: "Luis", product: "vase", units: 1, paid: 74, refunded: 0, state: "to ship", note: "Three days late. It is a gift." },
    { id: "1044", customer: "Mei", product: "cups", units: 1, paid: 34, refunded: 0, state: "shipped", note: "" },
    { id: "1045", customer: "Tom", product: "bowl", units: 1, paid: 46, refunded: 0, state: "to ship", note: "Ordered this morning." },
  ],
  messages: [
    { id: "dana", from: "Dana", short: "Dana got a broken mug", about: "1042", answered: false, text: "Two mugs came today and one is in pieces. Could I have my money back for that one?" },
    { id: "priya", from: "Priya", short: "Priya's cafe wants forty mugs", wants: { product: "mug", units: 40 }, answered: false, text: "I run a cafe and I would love forty of the speckled mugs. What could you do on price, and could I have them in three weeks?" },
    { id: "luis", from: "Luis", short: "Luis is asking where his vase is", about: "1043", answered: false, text: "Is my vase on its way? It is a birthday present for Saturday." },
  ],
  offers: [],
  code: null,
  rules: { refundsUnder: 0, repliesWithoutAsking: false },
  today: { sales: 214, orders: 5 },
  kilnPerWeek: 14,
  log: [],
});

type Day = Pick<Shop, "orders" | "messages" | "today">;

/** The days after the first one, in turn: whoever rings again finds new people waiting, never an empty shop. */
const DAYS: (() => Day)[] = [
  () => ({
    today: { sales: 168, orders: 4 },
    orders: [
      { id: "1051", customer: "Ben", product: "bowl", units: 1, paid: 46, refunded: 0, state: "delivered", note: "Unused, still in its box." },
      { id: "1052", customer: "Nora", product: "bowl", units: 1, paid: 46, refunded: 0, state: "delivered", note: "" },
      { id: "1053", customer: "Kofi", product: "mug", units: 3, paid: 84, refunded: 0, state: "to ship", note: "Ordered last night." },
    ],
    messages: [
      { id: "ben", from: "Ben", short: "Ben wants to send a bowl back", about: "1051", answered: false, text: "The bowl is lovely, but it is smaller than I thought. Can I send it back?" },
      { id: "nora", from: "Nora", short: "Nora asks if her bowl can go in the oven", about: "1052", answered: false, text: "Can the sea glass bowl go in the oven?" },
      { id: "aiko", from: "Aiko", short: "Aiko's gallery wants twelve tall vases", wants: { product: "vase", units: 12 }, answered: false, text: "Our gallery opens a spring show in five weeks. Could you make twelve tall vases for it, and at what price?" },
    ],
  }),
  () => ({
    today: { sales: 301, orders: 7 },
    orders: [
      { id: "1061", customer: "Sam", product: "cups", units: 1, paid: 34, refunded: 0, state: "delivered", note: "One of the pair has a crack." },
      { id: "1062", customer: "Ines", product: "seconds", units: 2, paid: 50, refunded: 0, state: "to ship", note: "Paid for two, wants one." },
      { id: "1063", customer: "Theo", product: "mug", units: 1, paid: 28, refunded: 0, state: "shipped", note: "" },
    ],
    messages: [
      { id: "sam", from: "Sam", short: "one of Sam's espresso cups has a crack", about: "1061", answered: false, text: "One of the two cups came with a crack. I love the other one. What can we do?" },
      { id: "ines", from: "Ines", short: "Ines ordered one box too many", about: "1062", answered: false, text: "I ordered two boxes of seconds and I only meant one. Can you take one off?" },
      { id: "robin", from: "Robin", short: "Robin's hotel wants thirty serving plates", wants: { product: "plate", units: 30 }, answered: false, text: "We run a small hotel and would like thirty serving plates. What would they cost, and when could we have them?" },
    ],
  }),
  () => { const { orders, messages, today } = newShop(); return { orders, messages, today }; },
];

/** The customers who still need something from the owner. */
export const waitingFor = (shop: Shop): Message[] => shop.messages.filter((m) => !m.answered && !m.settled);

/** Nobody is waiting for the owner and no offer is out: the day is done. */
export const dayIsDone = (shop: Shop): boolean => waitingFor(shop).length === 0 && shop.offers.every((o) => o.state === "confirmed");

/** A new day: new orders and new people. The owner's prices, stock, rules and the line on top stay as they left them. */
export function newDay(shop: Shop, day: number): void {
  Object.assign(shop, DAYS[(day - 1) % DAYS.length]!(), { offers: [], log: shop.log.slice(0, 12) });
}

export const product = (shop: Shop, id: string): Product | undefined => shop.products.find((p) => p.id === id);
export const order = (shop: Shop, id: string): Order | undefined => shop.orders.find((o) => o.id === id);
export const message = (shop: Shop, id: string): Message | undefined => shop.messages.find((m) => m.id === id);
export const offerTo = (shop: Shop, id: string): Offer | undefined => shop.offers.find((o) => o.message === id);

/** Whether a wish can be met and by when, worked out here so nobody promises a customer something the kiln cannot do. */
export function canMake(shop: Shop, wants: { product: ProductId; units: number }): string {
  const p = product(shop, wants.product)!;
  const short = wants.units - p.stock;
  if (short <= 0) return `${wants.units} are in stock now.`;
  const weeks = Math.ceil(short / shop.kilnPerWeek);
  return `${p.stock} are in stock and ${short} have to be made, which the kiln does in ${weeks} week${weeks === 1 ? "" : "s"} if it makes nothing else.`;
}

/** An amount as a person says it on the phone. */
export const spoken = (amount: number): string => {
  const cents = Math.round(amount * 100);
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  const dollars = `${whole} dollar${whole === 1 ? "" : "s"}`;
  return rest ? `${dollars} and ${rest} cents` : dollars;
};

const written = (amount: number): string => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;

/** What an action does to the shop, as one line for the page's log. The shop is changed in place. */
export function carryOut(shop: Shop, action: Action, because: Entry["because"], at: number): string {
  const text = change(shop, action);
  shop.log.unshift({ at, kind: action.kind, text, because });
  return text;
}

function change(shop: Shop, a: Action): string {
  switch (a.kind) {
    case "set_price": {
      const p = product(shop, a.product)!;
      const before = p.price;
      p.price = a.amount;
      return `${p.name}: ${written(before)} is now ${written(a.amount)}`;
    }
    case "set_stock": {
      const p = product(shop, a.product)!;
      p.stock = a.units;
      return a.units === 0 ? `${p.name} is marked sold out` : `${p.name}: ${a.units} in stock`;
    }
    case "banner":
      shop.banner = a.text;
      return `The line on top of the shop reads: ${a.text}`;
    case "mark_shipped": {
      const o = order(shop, a.order)!;
      o.state = "shipped";
      o.note = "";
      return `${o.customer}'s order ${o.id} is marked shipped`;
    }
    case "reply": {
      const m = message(shop, a.message)!;
      m.answered = true;
      m.answer = a.text;
      return `Answered ${m.from}: ${a.text}`;
    }
    case "refund": {
      const o = order(shop, a.order)!;
      o.refunded += a.amount;
      shop.today.sales -= a.amount;
      const asked = shop.messages.find((m) => m.about === o.id);
      if (asked) asked.settled = `${written(o.refunded)} went back.`;
      return `${written(a.amount)} back to ${o.customer} for order ${o.id}`;
    }
    case "offer": {
      const m = message(shop, a.message)!;
      const p = product(shop, a.product)!;
      shop.offers = shop.offers.filter((o) => o.message !== a.message);
      shop.offers.push({ message: a.message, to: m.from, product: a.product, units: a.units, unitPrice: a.amount, state: "sent" });
      m.answered = true;
      m.answer = `${a.units} x ${p.name} at ${written(a.amount)} each, ${written(a.units * a.amount)} in total.`;
      return `Offer to ${m.from}: ${m.answer}`;
    }
    case "confirm_offer": {
      const o = offerTo(shop, a.message)!;
      const p = product(shop, o.product)!;
      o.state = "confirmed";
      p.stock = Math.max(0, p.stock - o.units);
      shop.today.sales += o.units * o.unitPrice;
      shop.today.orders += 1;
      return `${o.to}'s order is confirmed: ${o.units} x ${p.name}, ${written(o.units * o.unitPrice)}`;
    }
    case "discount_code":
      shop.code = { name: a.text, percent: a.percent };
      return `Code ${a.text} takes ${a.percent}% off`;
    case "close_shop":
      shop.open = false;
      return "The shop is closed to new orders";
    case "open_shop":
      shop.open = true;
      return "The shop is open again";
    case "rule_refunds":
      shop.rules.refundsUnder = a.amount;
      return a.amount ? `Your rule: refunds up to ${written(a.amount)} go out without asking you` : "Your rule: every refund is read back to you first";
    case "rule_replies":
      shop.rules.repliesWithoutAsking = a.on;
      return a.on ? "Your rule: answers to customers go out without asking you" : "Your rule: every answer is read back to you first";
    case "undo":
      return "Undone";
  }
}
