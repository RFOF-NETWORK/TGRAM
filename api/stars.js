// Telegram Stars (XTR) of @toncoing_bot via the Bot Payments API. MAJOR is a separate TON jetton, loaded in the frontend.
// https://core.telegram.org/bots/payments-stars — read-only (getMyStarBalance, getStarTransactions).
const { verifyInitData } = require("./extension");
const userdb = require("./_userdb");

const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
const CACHE_MS = 60_000;
let cached = { at: 0, value: null, pending: null };

async function tg(method, params = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN fehlt");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Telegram-Fehler");
  return j.result;
}

const partnerType = p => (p && p.type) || "unbekannt";

// One shared Bot API read per instance per minute, so public callers cannot drive Bot API traffic.
async function snapshot() {
  if (cached.value && Date.now() - cached.at < CACHE_MS) return cached.value;
  if (cached.pending) return cached.pending;
  cached.pending = Promise.all([tg("getMyStarBalance"), tg("getStarTransactions", { limit: 50 })])
    .then(([bal, txs]) => {
      const transactions = (txs.transactions || []).map(t => ({
        id: t.id,
        amount: t.amount,
        date: t.date,
        direction: t.source ? "in" : "out",
        partner: partnerType(t.source || t.receiver),
      }));
      const earned = transactions.filter(t => t.direction === "in").reduce((s, t) => s + t.amount, 0);
      cached = { at: Date.now(), value: { balance: bal.amount ?? 0, earned, transactions }, pending: null };
      return cached.value;
    })
    .catch(e => { cached.pending = null; if (cached.value) return cached.value; throw e; });
  return cached.pending;
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "x-telegram-init-data");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).end();

  try {
    const data = await snapshot();
    const user = verifyInitData(String(req.headers["x-telegram-init-data"] || ""));
    const admin = user ? await userdb.isAdmin(user.id).catch(() => false) : false;
    res.setHeader("Cache-Control", "private, no-store");
    if (admin) return res.status(200).json(data);
    return res.status(200).json({ balance: data.balance, earned: data.earned, transactions: [] });
  } catch (e) {
    console.error("stars", e.message);
    return res.status(502).json({ error: "stars_unavailable" });
  }
};
