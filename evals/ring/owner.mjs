/**
 * An owner made of prepared sentences, on a real phone line: it rings the shop's real number, waits until the shop has
 * finished speaking, says its next sentence, and picks up when the shop rings back. Everything Twilio, the recogniser
 * and the voice do is therefore tested as a caller meets it, and the call can be listened to afterwards.
 *
 *   node evals/ring/owner.mjs <folder with lines.json and its audio> <https address this machine is reached at>
 *
 * Needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, SHOP_NUMBER, OWNER_NUMBER and SHOP_URL.
 */
import crypto from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const [dir, here] = process.argv.slice(2);
const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, SHOP_NUMBER, OWNER_NUMBER, SHOP_URL, BRAIN = "http://127.0.0.1:8787" } = process.env;
const lines = JSON.parse(readFileSync(`${dir}/lines.json`, "utf8")); // { call: [{ text, file, quiet? }], callback: [...] }
const note = (what, more = {}) => { const e = { at: Date.now(), what, ...more }; appendFileSync(`${dir}/events.jsonl`, `${JSON.stringify(e)}\n`); console.log(new Date(e.at).toISOString().slice(14, 23), what, JSON.stringify(more)); };

const loud = (ulaw) => { let sum = 0; for (const b of ulaw) { const u = ~b & 0xff, m = (((u & 15) << 3) + 132 << ((u >> 4) & 7)) - 132; sum += m * m; } return Math.sqrt(sum / ulaw.length); };
const QUIET_MS = 950, SPOKE_MS = 450, LOUD = 260;

const server = createServer(async (req, res) => {
  if (req.url === "/twiml") {
    res.setHeader("content-type", "text/xml");
    return res.end(`<Response><Connect><Stream url="${here.replace("https", "wss")}/media"/></Connect></Response>`);
  }
  if (req.url === (process.env.BRAIN_PATH ?? "/brain") && req.method === "POST") {
    let body = "";
    for await (const d of req) body += d;
    const t = Date.now();
    const r = await fetch(BRAIN, { method: "POST", body });
    const answer = await r.text();
    note("thought", { ms: Date.now() - t });
    res.statusCode = r.status;
    return res.end(answer);
  }
  res.statusCode = 404;
  res.end();
});

let calls = 0;
new WebSocketServer({ server, path: "/media" }).on("connection", (ws) => {
  const name = calls++ === 0 ? "call" : "callback";
  const script = [...lines[name]];
  const heard = [];
  let stream = "", spokeMs = 0, quietMs = 0, talking = false, began = 0;
  const next = () => {
    const line = script.shift();
    if (!line) return;
    talking = true;
    spokeMs = quietMs = 0;
    note("owner", { call: name, text: line.text });
    const audio = readFileSync(`${dir}/${line.file}`);
    for (let i = 0; i < audio.length; i += 800) ws.send(JSON.stringify({ event: "media", streamSid: stream, media: { payload: audio.subarray(i, i + 800).toString("base64") } }));
    ws.send(JSON.stringify({ event: "mark", streamSid: stream, mark: { name: "said" } }));
  };
  ws.on("message", (d) => {
    const m = JSON.parse(d);
    if (m.event === "start") { stream = m.start.streamSid; began = Date.now(); note("connected", { call: name }); if (name === "callback") setTimeout(next, 600); }
    if (m.event === "mark") { talking = false; spokeMs = quietMs = 0; note("owner done", { call: name }); }
    if (m.event === "media") {
      const audio = Buffer.from(m.media.payload, "base64");
      heard.push([Number(m.media.timestamp), audio]);
      if (talking) return;
      const ms = audio.length / 8;
      if (loud(audio) > LOUD) { if (!spokeMs) note("shop starts", { call: name }); spokeMs += ms; quietMs = 0; } else quietMs += ms;
      if (spokeMs > SPOKE_MS && quietMs > (script[0]?.quiet ?? QUIET_MS)) { note("shop done", { call: name }); spokeMs = quietMs = 0; next(); }
    }
    if (m.event === "stop") ws.close();
  });
  ws.on("close", () => {
    note("hung up", { call: name });
    const end = heard.at(-1)?.[0] ?? 0;
    const track = Buffer.alloc((end + 200) * 8, 0xff);
    for (const [at, audio] of heard) audio.copy(track, at * 8);
    writeFileSync(`${dir}/${name}.shop.ulaw`, track);
    writeFileSync(`${dir}/${name}.json`, JSON.stringify({ began, ms: end }));
    if (name === "callback" || !process.env.WAIT_FOR_CALLBACK) setTimeout(() => process.exit(0), 1500);
  });
});

server.listen(Number(process.env.PORT ?? 8941), "127.0.0.1", async () => {
  const sign = (url, form) => crypto.createHmac("sha1", token).update(url + Object.keys(form).sort().map((k) => k + form[k]).join("")).digest("base64");
  const url = `${SHOP_URL}/voice/fresh`, form = { From: OWNER_NUMBER };
  const { code } = await (await fetch(url, { method: "POST", headers: { "x-twilio-signature": sign(url, form) }, body: new URLSearchParams(form) })).json();
  writeFileSync(`${dir}/code`, code);
  note("shop", { code });
  await new Promise((r) => setTimeout(r, Number(process.env.PAUSE_BEFORE_MS ?? 0)));
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: "POST", headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` },
    body: new URLSearchParams({ From: OWNER_NUMBER, To: SHOP_NUMBER, Url: `${here}/twiml` }),
  });
  const d = await r.json();
  note("ringing", { status: r.status, sid: d.sid, problem: d.message });
  if (!r.ok) process.exit(1);
});
setTimeout(() => { note("gave up"); process.exit(1); }, Number(process.env.LIMIT_MS ?? 330_000)).unref();
