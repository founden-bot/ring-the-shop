/** The front door: Twilio's calls, the relay's sockets, the page's sockets. Everything else is the page itself. */
import { type BrainEnv } from "./brain.ts";
import { FrontDesk } from "./desk.ts";
import { ShopLine } from "./line.ts";
import { isTwilio, relay, twiml, xml } from "./twilio.ts";

export { FrontDesk, ShopLine };

export interface Env extends BrainEnv {
  SHOPS: DurableObjectNamespace<ShopLine>;
  DESK: DurableObjectNamespace<FrontDesk>;
  ASSETS: Fetcher;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_AUTH_TOKEN: string;
  PHONE_NUMBER: string;
  PUBLIC_URL: string;
  SALT: string;
  MINUTES_A_DAY: string;
  MINUTES_IN_30_DAYS: string;
  CALLS_A_DAY_PER_CALLER: string;
  MINUTES_A_CALL: string;
  /** For the project's own test calls: the number they come from, and the model endpoint that answers them. */
  TEST_CALLER?: string;
  TEST_BRAIN_URL?: string;
}

const desk = (env: Env) => env.DESK.getByName("desk");
const no = (status: number, text: string) => new Response(text, { status });

async function hash(env: Env, number: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.SALT}:${number}`));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signedForm(request: Request, env: Env): Promise<URLSearchParams | null> {
  const form = new URLSearchParams(await request.text());
  const { pathname, search } = new URL(request.url);
  return (await isTwilio(env.TWILIO_AUTH_TOKEN, `${env.PUBLIC_URL}${pathname}${search}`, form, request.headers.get("x-twilio-signature"))) ? form : null;
}

/** A call back costs the line, so it goes to ordinary numbers in the US and Canada only. */
const canCallBack = (country: string | null): "yes" | "no" => (country === "US" || country === "CA" ? "yes" : "no");

const connect = (env: Env, code: string, params: Record<string, string>): Response =>
  twiml(relay(`${env.PUBLIC_URL.replace(/^http/, "ws")}/relay/${code}`, { code, ...params }));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const [, area, a, b] = pathname.split("/");

    if (area === "voice" && request.method === "POST") {
      const form = await signedForm(request, env);
      if (!form) return no(403, "Only Twilio rings here.");
      if (a === "incoming") {
        const number = form.get("From") ?? "";
        const testing = Boolean(env.TEST_CALLER) && number === env.TEST_CALLER;
        const caller = await hash(env, number);
        const full = testing ? null : await desk(env).admit(caller);
        if (full) return twiml(`<Say>${xml(full)}</Say><Hangup/>`);
        const code = (await desk(env).shopOf(caller)) ?? (await desk(env).open());
        await desk(env).remember(caller, code);
        return connect(env, code, { caller, canCallBack: canCallBack(form.get("FromCountry")), testing: testing ? "yes" : "no" });
      }
      if (a === "fresh") {
        // For the project's own test calls: the next call from this number finds a shop nobody has touched.
        const code = await desk(env).open();
        await desk(env).remember(await hash(env, form.get("From") ?? ""), code);
        return Response.json({ code });
      }
      if (a === "callback" && b) {
        if ((form.get("AnsweredBy") ?? "human").startsWith("machine")) return twiml("<Hangup/>");
        const number = form.get("To") ?? "";
        return connect(env, b, { caller: await hash(env, number), canCallBack: "yes", reason: "callback", testing: number === env.TEST_CALLER ? "yes" : "no" });
      }
    }

    if (area === "relay" && a && request.headers.get("upgrade") === "websocket") {
      const signed = await isTwilio(env.TWILIO_AUTH_TOKEN, `${env.PUBLIC_URL.replace(/^http/, "ws")}${pathname}`, null, request.headers.get("x-twilio-signature"));
      return signed ? env.SHOPS.getByName(a).fetch(request) : no(403, "Only Twilio rings here.");
    }

    if (area === "live" && a && request.headers.get("upgrade") === "websocket") {
      return (await desk(env).has(a)) ? env.SHOPS.getByName(a).fetch(request) : no(404, "No shop has that number.");
    }

    if (area === "api" && a === "line") return Response.json({ phone: env.PHONE_NUMBER }, { headers: { "cache-control": "public, max-age=300" } });
    if (area === "api" && a === "shop" && b) {
      return (await desk(env).has(b)) ? Response.json(await env.SHOPS.getByName(b).look()) : no(404, "No shop has that number.");
    }
    if (area === "api") return no(404, "Nothing here.");
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
