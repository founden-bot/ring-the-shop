/**
 * One phone call, without the phone: the owner's words go in, the shop's words come out, and the books change on the way.
 *
 * This is where the promise of the whole project is kept:
 *   - an amount or a message is read back from the books' own data, never in the model's words,
 *   - a yes counts only when the owner heard the whole read-back (talking over it means it is read again),
 *   - when anything is refused, only the refusal is spoken, so the shop never claims something it did not do.
 */
import { type Action, type Shop, carryOut, waitingFor } from "./books.ts";
import { type Ask, type Thought, type Turn } from "./brain.ts";
import { canUndo, decide } from "./policy.ts";

export interface Waiting {
  action: Action;
  readback: string;
  heard: boolean;
}

export interface CallState {
  turns: Turn[];
  waiting: Waiting[];
  /** The books before the last thing that can be taken back. */
  before: { shop: Shop; what: string } | null;
  callback: boolean;
}

export const newCall = (): CallState => ({ turns: [], waiting: [], before: null, callback: false });

export interface Outcome {
  say: string;
  /** What changed in the shop, for the page. */
  done: string[];
  bye: boolean;
}

export type Think = (ask: Ask) => Promise<Thought>;

const TURNS_KEPT = 24;

export async function hear(think: Think, shop: Shop, call: CallState, said: string, news: string[], canCallBack: boolean, at: number): Promise<Outcome> {
  call.turns.push({ who: "owner", text: said });
  const first = call.waiting[0] ?? null;
  const told = call.turns.filter((t) => t.who === "shop").map((t) => t.text).join(" ");
  const raised = waitingFor(shop).map((m) => m.from).filter((name) => told.includes(name));
  const thought = await think({ shop, news, raised, turns: call.turns.slice(-TURNS_KEPT), waiting: first?.readback ?? null, undoable: call.before?.what ?? null, canCallBack });
  return settle(shop, call, thought, at);
}

export function settle(shop: Shop, call: CallState, thought: Thought, at: number): Outcome {
  const done: string[] = [];
  const refusals: string[] = [];
  let say = thought.say;
  if (thought.callback) call.callback = true;

  const first = call.waiting[0];
  if (first && thought.answer === "yes") {
    if (!first.heard) {
      // They said yes over the top of it. What they agreed to is not certain, so it is read once more.
      first.heard = true;
      return speak(call, `Just so we're sure. ${first.readback}`, done, false);
    }
    call.waiting.shift();
    // The shop may have changed since it was read out: the rules are asked again before anything happens.
    const still = decide(shop, first.action);
    if (still.may === "no") refusals.push(still.why);
    else done.push(carryOut(shop, first.action, "yes", at));
  } else if (first && (thought.answer === "no" || thought.do.length)) {
    call.waiting.shift();
  }

  const agreed = thought.answer === "yes" && first ? JSON.stringify(first.action) : null;
  for (const action of thought.do) {
    if (JSON.stringify(action) === agreed) continue; // it was carried out just now, on the yes
    if (action.kind === "undo") {
      if (!call.before) refusals.push("There is nothing left that I can take back. Money and messages that went out stay out.");
      else {
        const log = shop.log;
        const { shop: old, what } = call.before;
        Object.assign(shop, structuredClone(old));
        shop.log = [{ at, kind: "undo", text: `Taken back: ${what}`, because: "small" }, ...log];
        call.before = null;
        done.push(`Taken back: ${what}`);
      }
      continue;
    }
    const verdict = decide(shop, action);
    if (verdict.may === "no") refusals.push(verdict.why);
    else if (verdict.may === "ask") call.waiting.push({ action, readback: verdict.readback, heard: true });
    else {
      const old = structuredClone(shop);
      const what = carryOut(shop, action, verdict.because, at);
      if (canUndo(action)) call.before = { shop: old, what };
      done.push(what);
    }
  }

  if (refusals.length) say = refusals.join(" ");
  const next = call.waiting[0];
  if (next) {
    next.heard = true;
    say = `${say} ${next.readback}`.trim();
  }
  if (!say) say = done.length ? `${done.join(". ")}.` : "Sorry, say that once more?";
  return speak(call, say, done, thought.bye && !next);
}

function speak(call: CallState, say: string, done: string[], bye: boolean): Outcome {
  call.turns.push({ who: "shop", text: say });
  return { say, done, bye };
}

/**
 * The owner talked over us: keep only what they heard, and don't count a yes to something they never heard.
 *
 * People answer before a question is quite finished, and the line's own idea of where it was cut runs a word behind. So
 * what has to have been heard is what they agree to, the amount and the name, not the "shall I?" after it.
 */
export function interrupted(call: CallState, heardText: string): void {
  const last = call.turns[call.turns.length - 1];
  if (last?.who !== "shop") return;
  const next = call.waiting[0];
  if (next && !heardEnough(last.text, heardText, next.readback)) next.heard = false;
  last.text = heardText.trim() ? `${heardText.trim()} (cut off)` : "(cut off)";
}

const words = (t: string): string[] => t.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

function heardEnough(spokenText: string, heardText: string, readback: string): boolean {
  const question = readback.match(/[^.?!]+\?$/)?.[0] ?? "";
  const statement = readback.slice(0, readback.length - question.length).trim() || readback;
  const before = words(spokenText.slice(0, spokenText.lastIndexOf(readback))).length;
  return words(heardText).length >= before + words(statement).length - 1;
}
