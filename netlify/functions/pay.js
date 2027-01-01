// Stitch Express payments. Secrets live in Netlify environment variables, never in the website.
const catalogue = require("./catalogue.json"); // prices charged. Keep in step with index.html
const API = "https://express.stitch.money/api/v1";
const DELIVERY = 99, EXPRESS = 180, FREE_OVER = 1500, CODE = "MOMENT10", OFF = 0.10;

const reply = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function call(path, options) {
  const res = await fetch(API + path, options);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { console.error("Stitch", path, res.status, JSON.stringify(json)); throw new Error("Stitch error"); }
  return json.data;
}

async function auth() {
  const data = await call("/token", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId: process.env.STITCH_CLIENT_ID, clientSecret: process.env.STITCH_CLIENT_SECRET, scope: "client_paymentrequest" })
  });
  return { Authorization: "Bearer " + data.accessToken, "Content-Type": "application/json" };
}

function total(items, ship, code) {
  if (!Array.isArray(items) || !items.length || items.length > 30) return null;
  let sub = 0;
  for (const { id, qty } of items) {
    const p = catalogue[id];
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 10) return null;
    sub += p.price * qty;
  }
  const off = code === CODE ? Math.round(sub * OFF) : 0;
  const fee = ship === "Collect" ? 0 : ship === "Express" ? EXPRESS : sub - off >= FREE_OVER ? 0 : DELIVERY;
  return sub - off + fee;
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "GET") {
      const id = (event.queryStringParameters || {}).id || "";
      if (!/^[\w-]{6,80}$/.test(id)) return reply(400, { error: "Bad id" });
      const data = await call("/payment-links/" + id, { headers: await auth() });
      return reply(200, { paid: ["PAID", "SETTLED"].includes(data.payment.status) });
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "Not allowed" });

    const o = JSON.parse(event.body || "{}");
    const rand = total(o.items, o.ship, o.code);
    const name = String(o.name || "").trim().slice(0, 40);
    if (rand === null || name.length < 3 || !/^MK-[A-Z0-9]{4,10}$/.test(o.no)) return reply(400, { error: "Check your details" });

    const data = await call("/payment-links", {
      method: "POST", headers: await auth(),
      body: JSON.stringify({ amount: rand * 100, merchantReference: o.no, payerName: name }) // amount in cents
    });
    const back = process.env.URL + "/"; // set by Netlify; register this exact address with Stitch
    return reply(200, { id: data.payment.id, link: data.payment.link + "?redirect_url=" + encodeURIComponent(back) });
  } catch (e) {
    console.error(e);
    return reply(502, { error: "Payment could not be started" });
  }
};
