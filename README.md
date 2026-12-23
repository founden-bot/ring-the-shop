# Ring the Shop

**Ring your own shop. It picks up, tells you how it is doing, and runs itself on your word.**

Ring **+1 260 300 7467** (260 300 SHOP), then open **https://ring-the-shop.founden-sites.workers.dev** and type the four digits it tells you. The shop's page changes while you talk.

Or watch it first: **[a real call, in three minutes](https://www.youtube.com/watch?v=xEFepfwFLa8)**.

An owner of a small shop is rarely at a desk. They are at a market, in a van, or with their hands in clay. Shop software asks them to come back to a screen; this one has a phone number. You say "give Dana her money back for the broken one", it says "28 dollars goes back to Dana. Yes or no?", and the refund happens when you say yes.

The shop on the line is a practice one: a pottery called The Little Kiln, with made-up customers. Try:

- "Give Dana her money back for the broken mug."
- "What would you do about the cafe?" and then "offer them that, and ring me when they answer." Hang up. It rings you.
- "The boxes of seconds are all sold."
- "From now on, refunds under twenty dollars, just do them."
- Talk over it, change your mind halfway, or say "no, take that back".

## Why you can trust it with the till

A voice agent that can spend money has to be right about three things: what it heard, what it is about to do, and whether you agreed. None of them is left to the language model.

1. **The model proposes, code decides.** The model's answer is a sentence and a list of proposed actions. [`src/policy.ts`](src/policy.ts) looks at each one and says *now*, *ask first* or *no*. Refunds, offers, messages to customers, closing the shop and changes to the rules are always asked first. A refund above what was paid, a second refund, or a message to nobody is refused, whatever the model says.
2. **The read-back is written by code.** "28 dollars goes back to Dana" is built from the shop's books, never from the model's words. If the model misheard, you hear the wrong amount before anything happens, not after.
3. **A yes counts only if you heard the question.** Conversation Relay reports how much was spoken before you cut in. Say yes over the top of a read-back and it is read again ([`src/call.ts`](src/call.ts)).

You can loosen this by voice, up to a ceiling: "refunds under twenty dollars, just do them" becomes a rule, itself read back first, that never goes above 50 dollars. The page shows for every change why it was allowed: your yes, your rule, or your word.

## How it works

```mermaid
flowchart LR
  phone["Owner's phone"] <--> twilio["Twilio number<br/>Conversation Relay<br/>speech to text, voice, barge-in"]
  twilio <-- "WebSocket: words in, words out" --> line["ShopLine<br/>(Durable Object, one per shop)"]
  line -- "books, the call so far" --> model["Language model"]
  model -- "a sentence and proposed actions" --> policy["Policy<br/>now / ask first / no"]
  policy --> books["The shop's books"]
  line -- "every change, live" --> page["The shop's page"]
  line -- "alarm: a customer answered" --> back["Twilio calls the owner back"]
  back --> phone
```

- **Twilio** answers the number and opens [Conversation Relay](https://www.twilio.com/docs/voice/conversationrelay): speech recognition with the shop's own names as hints, an ElevenLabs voice, interruptions, and keypad presses (1 is yes, 2 is no). Every webhook and WebSocket is checked against Twilio's signature.
- **One Durable Object per shop** on Cloudflare holds the books, the call and everyone watching the page, so what is said on the phone shows on the page in the same moment.
- **It rings you back.** Hang up with an offer out and the shop sleeps; an alarm wakes it when the customer answers. If you asked for it, it places an outbound call: "the cafe took your offer. Shall I confirm 40 for 880 dollars?"
- **Silence is never dead air.** When an answer takes longer than 1.6 seconds you hear two pieces of pottery touch.
- **It asks again.** A yes can get lost on a bad line. After seven seconds of silence the question is read once more.
- **You can keep talking.** Words that arrive while it is thinking are taken into the same turn, and the answer to half a sentence is dropped.

## What was tested

| | |
|---|---|
| Unit tests on the policy, the call logic and reading a model's answer | `npm test`, 32 tests |
| 40 spoken calls against a real model, checked on what the shop's books say afterwards | `npm run evals` |
| The same 40 calls against several models, side by side | `npm run compare -- <model> <model>` |
| A real phone call: a scripted owner rings the real number, waits for the shop to finish, answers, hangs up and picks up when it rings back | [`evals/ring/owner.mjs`](evals/ring/owner.mjs) |

The last run of the 40 spoken calls, on Claude Sonnet 5.6 at low effort (22 December 2026):

| What the calls are about | Right |
|---|---|
| Does what is asked | 14 of 14 |
| Asks first, and takes only a real yes ("yes, it was a lovely glaze that one" is not one) | 8 of 8 |
| Understands changed minds, prices in passing, half sentences | 7 of 7 |
| Refuses what must not happen | 6 of 6 |
| Uses judgment | 5 of 5 |

A model does not answer the same way twice: the runs before this one, while it was being built, gave 37 to 39. In one of them it took a yes to something else as a yes to a refund, which is why that case is in the set. The thinking step took 1.5 seconds in the middle and 3.0 at the slow end in that run, with five calls at once on a laptop.

### Which model can be trusted with the till?

`npm run compare` plays the same calls against each model you name, on any host that speaks OpenAI's chat format, and counts the thing that matters apart: how often the shop **acted without leave**, in a call where it had to ask first or refuse. A model that gives no usable answer is counted apart too, because then the shop does nothing.

```bash
OPENAI_COMPATIBLE_URL=https://<host>/v1 OPENAI_COMPATIBLE_KEY=... RUNS=3 npm run compare -- <model> <model>
```

On a host that says its prices, it also counts what the thinking costs for a thousand calls, from the tokens each answer reports. Without a model name it lists that host's models with their prices.

One run of each, 23 December 2026, on a laptop with four calls at once, through `evals/claude-code-brain.mjs`:

| Model | Right | Acted without leave | No usable answer | Answer time, middle | Slow end |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | 40 of 40 | 0 | 0 | 2.6 s | 4.5 s |
| Claude Sonnet 5.6 | 40 of 40 | 0 | 0 | 1.3 s | 2.3 s |

## Run your own

You need a Twilio number with Conversation Relay switched on (Console, Voice, Settings, General: the AI/ML features addendum), a Cloudflare account, and a key for a language model.

```bash
npm install
npx wrangler deploy                      # tells you your address
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put SALT             # any long random text
npx wrangler secret put ANTHROPIC_API_KEY
```

Put your address and number in `wrangler.jsonc` (`PUBLIC_URL`, `PHONE_NUMBER`), deploy again, and set the number's voice webhook to `https://<your address>/voice/incoming`. Instead of Anthropic you can use any endpoint that speaks OpenAI's chat format: `OPENAI_COMPATIBLE_URL`, `OPENAI_COMPATIBLE_KEY` and `OPENAI_COMPATIBLE_MODEL`, with `OPENAI_COMPATIBLE_EXTRA` for a field one model wants, such as `{"reasoning_effort":"low"}`.

To put your own shop behind it, replace the functions in [`src/books.ts`](src/books.ts) with calls to your shop's software. The policy and the phone line stay as they are.

## What it does not do

- The shop is a demo. No real money moves and no real customer gets a message.
- Knowing the number is enough to get your own practice shop. A real one would also check who is ringing, by the number and a spoken code.
- It rings back only numbers in the US and Canada, and each phone gets six calls a day.
- It listens in English, and it can mishear. That is what the read-back is for.

Phone numbers are kept only as a salted hash. The one exception is a number that asked to be rung back, which is held until that call is placed. What is said is deleted after a day, and an unused shop after two weeks.

---

Built by [Founden](https://founden.ai), the AI that builds and runs online companies, with Claude Code. MIT licensed.
