/** The page only listens: every change it shows was made on the phone. */
const $ = (id) => document.getElementById(id);
const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const make = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const money = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

const glaze = { mug: "#d9cbb8", bowl: "#8fbfc0", vase: "#2f4a7d", cups: "#e6ddd0", plate: "#c9d6c4", seconds: "#cdb79b" };
const speckle = Array.from({ length: 26 }, (_, i) => `<circle cx="${28 + ((i * 37) % 54)}" cy="${40 + ((i * 23) % 52)}" r="${i % 3 ? 0.9 : 1.5}" fill="#7a6a55" opacity=".55"/>`).join("");
const art = {
  mug: `<path d="M26 36h58v44a16 16 0 0 1-16 16H42a16 16 0 0 1-16-16z" fill="${glaze.mug}"/><path d="M84 46h8a13 13 0 0 1 0 28h-8" fill="none" stroke="${glaze.mug}" stroke-width="8"/>${speckle}<ellipse cx="55" cy="36" rx="29" ry="6" fill="#b7a68f"/>`,
  bowl: `<path d="M14 48h92c0 28-18 44-46 44S14 76 14 48z" fill="${glaze.bowl}"/><ellipse cx="60" cy="48" rx="46" ry="10" fill="#5f9596"/><path d="M44 92h32v6H44z" fill="#7dafb0"/><path d="M24 62c10 8 60 9 72 0" stroke="#b9dcdc" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  vase: `<path d="M50 12h20c0 14-4 16-4 24 0 12 20 18 20 42 0 18-10 28-26 28S34 96 34 78c0-24 20-30 20-42 0-8-4-10-4-24z" fill="${glaze.vase}"/><ellipse cx="60" cy="12" rx="10" ry="3" fill="#1d3059"/><path d="M42 72c4-10 12-14 14-20" stroke="#6b86bd" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  cups: `<g id="c"><path d="M14 52h38v22a14 14 0 0 1-14 14H28a14 14 0 0 1-14-14z" fill="${glaze.cups}"/><ellipse cx="33" cy="52" rx="19" ry="5" fill="#6b4a33"/><path d="M14 70h38v4a14 14 0 0 1-1 5H15a14 14 0 0 1-1-5z" fill="#c78f6a"/></g><use href="#c" x="54" y="-8"/>`,
  plate: `<ellipse cx="60" cy="62" rx="50" ry="34" fill="${glaze.plate}"/><ellipse cx="60" cy="60" rx="33" ry="21" fill="#b3c4ae"/><ellipse cx="60" cy="59" rx="33" ry="20" fill="#d8e2d4"/>`,
  seconds: `<path d="M18 46h84v48a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6z" fill="${glaze.seconds}"/><path d="M18 46l12-16h60l12 16z" fill="#e2d2bb"/><path d="M34 46c0-14 20-14 20 0zM62 46c0-20 26-20 26 0z" fill="#8fbfc0"/><path d="M52 66h16" stroke="#8a744f" stroke-width="4" stroke-linecap="round"/>`,
};
const because = { yes: "You said yes", rule: "Your rule", small: "On your word", shop: "" };

let before = null;
let started = 0;

function flash(el) { el.classList.remove("new"); void el.offsetWidth; el.classList.add("new"); }

function pieces(shop) {
  const list = $("pieces");
  for (const p of shop.products) {
    let li = list.querySelector(`[data-id="${p.id}"]`);
    if (!li) {
      li = make("li", undefined, "piece");
      li.dataset.id = p.id;
      const pic = make("div", undefined, "art");
      pic.innerHTML = `<svg viewBox="0 0 120 110" aria-hidden="true">${art[p.id]}</svg>`;
      const what = make("div", undefined, "what");
      what.append(make("span", p.name), make("span", "", "price"));
      li.append(pic, what, make("p", "", "stock"));
      list.append(li);
    }
    const was = before?.shop.products.find((q) => q.id === p.id);
    const price = li.querySelector(".price"), stock = li.querySelector(".stock");
    say(price, money(p.price));
    say(stock, p.stock === 0 ? "Sold out" : p.stock <= 3 ? `Only ${p.stock} left` : `${p.stock} in stock`);
    li.classList.toggle("gone", p.stock === 0);
    if (was && was.price !== p.price) flash(price);
    if (was && was.stock !== p.stock) flash(stock);
  }
}

function list(el, items, none) {
  el.replaceChildren(...(items.length ? items : [make("li", none, "empty")]));
}

function draw(v) {
  const { shop } = v;
  $("start").hidden = true;
  $("shop").hidden = false;
  say($("shop-name"), shop.name);
  say($("shop-open"), shop.open ? "Open" : "Closed for now");
  document.querySelector(".front").classList.toggle("closed", !shop.open);
  say($("banner"), shop.code ? `${shop.banner} Code ${shop.code.name}: ${shop.code.percent}% off.` : shop.banner);
  if (before && (before.shop.banner !== shop.banner || before.shop.code?.name !== shop.code?.name)) flash($("banner"));
  pieces(shop);
  $("waiting").hidden = !v.waiting;
  say($("waiting-text"), v.waiting ?? "");
  list($("log"), shop.log.slice(0, 12).map((l) => { const li = make("li", l.text); if (because[l.because]) li.append(make("small", because[l.because])); return li; }), "Nothing yet. Tell the shop what to do.");
  if (before && before.shop.log.length !== shop.log.length) flash($("log").firstElementChild);
  list($("talk"), v.talk.map((t) => make("li", t.text, `by-${t.who}`)), "Ring the shop and it shows here.");
  if (!before || before.talk.length !== v.talk.length) $("talk").scrollTop = $("talk").scrollHeight;
  list($("rules"), [
    make("li", shop.rules.refundsUnder ? `Refunds up to ${money(shop.rules.refundsUnder)} go out without asking` : "Every refund waits for your yes"),
    make("li", shop.rules.repliesWithoutAsking ? "Customers get an answer without asking you" : "Every answer to a customer waits for your yes"),
  ]);
  const line = $("line");
  line.hidden = false;
  if (v.onThePhone && !before?.onThePhone) started = Date.now();
  line.classList.toggle("on", v.onThePhone);
  tick(v);
  before = v;
}

function tick(v = before) {
  if (!v) return;
  const s = Math.floor((Date.now() - started) / 1000);
  say($("line-text"), v.onThePhone ? `On the phone ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "Not on the phone");
}
setInterval(tick, 1000);

function watch(code) {
  const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/live/${code}`);
  let heard = false;
  ws.onmessage = (e) => { heard = true; draw(JSON.parse(e.data)); };
  ws.onclose = () => { if (heard) setTimeout(() => watch(code), 1500); else say($("problem"), "No shop has that number. Listen for the four digits when it picks up."); };
}

$("open").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("code").value.trim();
  if (!/^\d{4}$/.test(code)) return say($("problem"), "It is four digits.");
  say($("problem"), "");
  history.replaceState(null, "", `#${code}`);
  watch(code);
});

const line = await fetch("/api/line").then((r) => r.json()).catch(() => ({}));
if (line.phone) {
  const m = line.phone.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  say($("phone"), m ? `+1 ${m[1]} ${m[2]} ${m[3]}` : line.phone);
  $("phone").href = `tel:${line.phone}`;
}
if (/^#\d{4}$/.test(location.hash)) watch(location.hash.slice(1));
