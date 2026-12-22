/**
 * One shop and its phone line, kept in a Durable Object: the books, the call that is on, and everyone watching the page.
 *
 * A call and the page meet here, so what is said on the phone shows on the shop's page in the same moment. When the
 * owner has hung up, the object sleeps, and an alarm wakes it for what happens next: a customer answers, and if the
 * owner asked for it, the shop rings them back.
 */
import { DurableObject } from "cloudflare:workers";
import { type Shop, dayIsDone, message, newDay, newShop, offerTo, product, spoken, waitingFor } from "./books.ts";
import { type Thought, think } from "./brain.ts";
import { type CallState, hear, interrupted, newCall } from "./call.ts";
import type { Env } from "./index.ts";
import { placeCall } from "./twilio.ts";

const ANSWER_AFTER_MS = 35_000;
const CUE_AFTER_MS = 1_600;
const ASK_AGAIN_AFTER_MS = 7_000;
const FORGET_AFTER_MS = 14 * 86_400_000;
const WORDS_FORGOTTEN_AFTER_MS = 24 * 3_600_000;

interface Kept {
  shop: Shop;
  news: string[];
  /** Which day it is at this shop, counted from the first call. */
  day: number;
  /** How often the owner has rung. */
  calls: number;
  talk: { who: "owner" | "shop"; text: string; at: number }[];
  lastCallAt: number;
  /** The number to ring back, held only until that one call is placed. */
  ringBack: string | null;
  customerAnswersAt: number | null;
}

interface OnThePhone {
  socket: WebSocket;
  caller: string;
  number: string;
  canCallBack: boolean;
  testing: boolean;
  startedAt: number;
  state: CallState;
  /** Words that came in and are not answered yet. */
  heard: string[];
  thinking: boolean;
  /** Runs while nobody speaks and the shop waits for the owner. */
  silence: ReturnType<typeof setTimeout> | null;
  askedAgain: boolean;
  limit: ReturnType<typeof setTimeout> | null;
}

const fresh = (): Kept => ({ shop: newShop(), news: [], day: 0, calls: 0, talk: [], lastCallAt: 0, ringBack: null, customerAnswersAt: null });

/** About how long a sentence takes to say, so the line is not hung up in the middle of a goodbye. */
const speakingTime = (text: string): number => 1_200 + text.length * 48;

export class ShopLine extends DurableObject<Env> {
  private kept: Kept = fresh();
  private phone: OnThePhone | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.kept = (await ctx.storage.get<Kept>("kept")) ?? fresh();
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    if (pathname.startsWith("/live/")) {
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify(this.view()));
    } else {
      server.accept();
      server.addEventListener("message", (e) => void this.fromTwilio(server, String(e.data)));
      server.addEventListener("close", () => void this.hungUp(server));
      server.addEventListener("error", () => void this.hungUp(server));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // The page only listens. These exist so a sleeping object can hold its sockets.
  override webSocketMessage(): void {}
  override webSocketClose(ws: WebSocket): void {
    try { ws.close(); } catch { /* it is closed already */ }
  }

  private view() {
    const { shop, talk, calls } = this.kept;
    return { shop: { ...shop, products: shop.products.map(({ cost: _cost, ...p }) => p) }, talk: talk.slice(-40), calls, onThePhone: this.phone !== null, waiting: this.phone?.state.waiting[0]?.readback ?? null };
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put("kept", this.kept);
    const view = JSON.stringify(this.view());
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(view); } catch { /* that viewer left */ }
    }
  }

  private async fromTwilio(socket: WebSocket, data: string): Promise<void> {
    let m: Record<string, unknown>;
    try { m = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    switch (m["type"]) {
      case "setup": return this.answered(socket, m);
      case "prompt": if (m["last"] !== false) return this.said(String(m["voicePrompt"] ?? "")); return;
      case "interrupt": if (this.phone) interrupted(this.phone.state, String(m["utteranceUntilInterrupt"] ?? "")); return;
      case "dtmf": return this.said(m["digit"] === "1" ? "Yes." : m["digit"] === "2" ? "No." : "");
      case "info":
        if (m["name"] === "agentSpeaking" || m["name"] === "clientSpeaking") this.speaking(m["value"] === "on");
        return;
      case "error": console.error("Twilio reports", m["description"]);
    }
  }

  private async answered(socket: WebSocket, m: Record<string, unknown>): Promise<void> {
    const p = (m["customParameters"] ?? {}) as Record<string, string>;
    const outbound = p["reason"] === "callback";
    const number = String((outbound ? m["to"] : m["from"]) ?? "");
    this.phone = {
      socket, number, caller: p["caller"] ?? "", canCallBack: p["canCallBack"] === "yes", testing: p["testing"] === "yes",
      startedAt: Date.now(), state: newCall(), heard: [], thinking: false, silence: null, askedAgain: false,
      limit: setTimeout(() => void this.timeIsUp(), Number(this.env.MINUTES_A_CALL) * 60_000),
    };
    const hello = this.greeting(p["code"] ?? "", outbound);
    this.kept.calls += 1;
    this.kept.news = [];
    this.kept.customerAnswersAt = null;
    this.say(hello);
    await this.save();
  }

  private greeting(code: string, outbound: boolean): string {
    const { shop, news, calls } = this.kept;
    const accepted = shop.offers.find((o) => o.state === "accepted");
    if (accepted && this.phone) {
      const readback = `Shall I confirm ${accepted.units} for ${accepted.to} at ${spoken(accepted.units * accepted.unitPrice)}?`;
      this.phone.state.waiting.push({ action: { kind: "confirm_offer", message: accepted.message }, readback, heard: true });
      return `${outbound ? "Hi, it's your shop. You asked me to ring." : "Hello again."} ${news.join(" ")} ${readback}`;
    }
    const newDayToday = calls > 0 && !news.length && dayIsDone(shop);
    if (newDayToday) newDay(shop, (this.kept.day += 1));
    const people = waitingFor(shop).map((m) => m.short);
    const last = people.pop();
    const waiting = !last ? "" : people.length ? `${people.join(", ")}, and ${last}` : last;
    if (calls === 0 || newDayToday) {
      const hello = calls === 0
        ? `Hi, it's your shop. A practice one, with made-up customers. To watch along, its number is ${code.split("").join(" ")}.`
        : "Hi, it's your shop, and it's a new day.";
      return `${hello} You took ${spoken(shop.today.sales)} today. Three people are waiting: ${waiting}. Who first?`;
    }
    if (!news.length && !waiting) return "Hello again. Nothing new since you hung up. What can I do for you?";
    return `Hello again. ${news.join(" ")} ${waiting ? `Still waiting for you: ${waiting}.` : ""} What would you like to do?`.replace(/ +/g, " ");
  }

  private say(text: string): void {
    const phone = this.phone;
    if (!phone) return;
    if (phone.state.turns[phone.state.turns.length - 1]?.text !== text) phone.state.turns.push({ who: "shop", text });
    this.kept.talk.push({ who: "shop", text, at: Date.now() });
    phone.socket.send(JSON.stringify({ type: "text", token: text, last: true }));
  }

  /** The line tells who is speaking. Only when both have stopped does the owner's silence count. */
  private speaking(on: boolean): void {
    const phone = this.phone;
    if (!phone) return;
    if (phone.silence) clearTimeout(phone.silence);
    phone.silence = on || phone.askedAgain ? null : setTimeout(() => this.askAgain(phone), ASK_AGAIN_AFTER_MS);
  }

  /** A yes can get lost in the last words of the question, or on a bad line. Once, the shop asks again. */
  private askAgain(phone: OnThePhone): void {
    if (this.phone !== phone || phone.thinking) return;
    phone.askedAgain = true;
    const waiting = phone.state.waiting[0];
    this.say(waiting ? `Sorry, I didn't hear an answer. ${waiting.readback}` : "I'm still here. What can I do for you?");
    if (waiting) waiting.heard = true;
    void this.save();
  }

  private async said(text: string): Promise<void> {
    const phone = this.phone;
    if (!phone || !text.trim()) return;
    if (phone.silence) clearTimeout(phone.silence);
    phone.askedAgain = false;
    phone.heard.push(text.trim());
    this.kept.talk.push({ who: "owner", text: text.trim(), at: Date.now() });
    await this.save();
    if (phone.thinking) return; // the turn under way takes these words with it
    phone.thinking = true;
    try {
      while (phone.heard.length && this.phone === phone) await this.turn(phone);
    } finally {
      phone.thinking = false;
    }
  }

  private async turn(phone: OnThePhone): Promise<void> {
    const words = phone.heard.splice(0).join(" ");
    // Silence on a phone sounds like a dropped line. When an answer takes a moment, two pieces of pottery touch.
    const cue = setTimeout(() => {
      try { phone.socket.send(JSON.stringify({ type: "play", source: `${this.env.PUBLIC_URL}/clink.mp3`, preemptible: true, interruptible: true })); } catch { /* they hung up */ }
    }, CUE_AFTER_MS);
    try {
      const out = await hear(
        async (ask) => {
          const thought: Thought = await think(phone.testing && this.env.TEST_BRAIN_URL ? { BRAIN_URL: this.env.TEST_BRAIN_URL } : this.env, ask);
          clearTimeout(cue);
          // They went on talking while this was being thought: the answer is to half a sentence, so it is dropped.
          if (phone.heard.length) throw new Superseded();
          return thought;
        },
        this.kept.shop, phone.state, words, [], phone.canCallBack, Date.now(),
      );
      if (phone.state.callback && phone.canCallBack) this.kept.ringBack = phone.number;
      this.say(out.say);
      await this.save();
      if (out.bye) phone.askedAgain = true; // nothing more is asked of them
      if (out.bye) setTimeout(() => this.hangUp(phone), speakingTime(out.say));
    } catch (e) {
      if (e instanceof Superseded) {
        phone.state.turns.pop();
        phone.heard.unshift(words);
        return;
      }
      console.error("A turn failed", e instanceof Error ? e.message : e);
      this.say("Sorry, I lost my thread for a moment. Could you say that again?");
      await this.save();
    } finally {
      clearTimeout(cue);
    }
  }

  private hangUp(phone: OnThePhone): void {
    try { phone.socket.send(JSON.stringify({ type: "end" })); } catch { /* the line is down already */ }
  }

  private async timeIsUp(): Promise<void> {
    const phone = this.phone;
    if (!phone) return;
    const bye = "That's all the time this practice line gives one call. Everything you decided is kept. Ring again any time.";
    this.say(bye);
    await this.save();
    setTimeout(() => this.hangUp(phone), speakingTime(bye));
  }

  private async hungUp(socket: WebSocket): Promise<void> {
    const phone = this.phone;
    if (!phone || phone.socket !== socket) return;
    this.phone = null;
    if (phone.limit) clearTimeout(phone.limit);
    if (phone.silence) clearTimeout(phone.silence);
    this.kept.lastCallAt = Date.now();
    if (this.kept.shop.offers.some((o) => o.state === "sent")) this.kept.customerAnswersAt = Date.now() + ANSWER_AFTER_MS;
    await this.save();
    await this.ctx.storage.setAlarm(this.kept.customerAnswersAt ?? Date.now() + WORDS_FORGOTTEN_AFTER_MS);
    await this.env.DESK.getByName("desk").spent(phone.caller, (Date.now() - phone.startedAt) / 1000);
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    if (this.phone) return;
    if (this.kept.customerAnswersAt && now >= this.kept.customerAnswersAt) {
      this.kept.customerAnswersAt = null;
      this.customerAnswers(now);
      await this.save();
      await this.ctx.storage.setAlarm(now + WORDS_FORGOTTEN_AFTER_MS);
      const to = this.kept.ringBack;
      this.kept.ringBack = null;
      await this.ctx.storage.put("kept", this.kept);
      if (to) await placeCall(this.env, this.env.PHONE_NUMBER, to, `${this.env.PUBLIC_URL}/voice/callback/${this.ctx.id.name}`);
      return;
    }
    if (now - this.kept.lastCallAt >= FORGET_AFTER_MS) return this.ctx.storage.deleteAll();
    this.kept.talk = [];
    this.kept.ringBack = null;
    await this.save();
    await this.ctx.storage.setAlarm(this.kept.lastCallAt + FORGET_AFTER_MS);
  }

  /** The made-up customer's side of the story: a fair price is taken, a high one gets a question back. */
  private customerAnswers(at: number): void {
    const { shop, news } = this.kept;
    const offer = shop.offers.find((o) => o.state === "sent");
    if (!offer) return;
    const p = product(shop, offer.product)!;
    const m = message(shop, offer.message)!;
    const fair = p.price * 0.9;
    if (offer.unitPrice <= fair) {
      offerTo(shop, offer.message)!.state = "accepted";
      m.text = "Yes please, that works for us.";
      news.push(`${offer.to} took your offer: ${offer.units} at ${spoken(offer.unitPrice)} each.`);
    } else {
      const wish = Math.round(p.price * 0.85);
      m.text = `They are lovely, but could you do ${wish} dollars each?`;
      m.answered = false;
      news.push(`${offer.to} answered. Could you do ${spoken(wish)} each?`);
    }
    shop.log.unshift({ at, kind: "customer", text: `${offer.to} answered: ${m.text}`, because: "shop" });
  }

  /** For the page's first look, before its socket is up. */
  look() {
    return this.view();
  }
}

class Superseded extends Error {}
