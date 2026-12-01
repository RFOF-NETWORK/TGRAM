// AXF is never handed out for free: users buy it with Telegram Stars (XTR).
// Telegram itself is the ledger: every Stars payment with payload "AXF:<uid>" is listed by
// getStarTransactions, so claims survive restarts without a separate database.
// Until the AXF jetton minter is deployed (AXF_MINTER), claims are reserved, not yet on-chain.

const AXF_PER_STAR = Number(process.env.AXF_PER_STAR || 1);
const AXF_MINTER = (process.env.AXF_MINTER || "").trim();
const PAYLOAD_PREFIX = "AXF:";
const PAGE = 100;
const MAX_PAGES = 500;

async function tg(method, params) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Telegram-Fehler");
  return j.result;
}

const payloadFor = (uid) => `${PAYLOAD_PREFIX}${uid}`;
const isAxfPayload = (payload, uid) => payload === payloadFor(uid);

const LEDGER_TTL_MS = 60_000;
let ledgerCache = { at: 0, value: null, pending: null };

// One pass over the Star history per instance per minute, shared by every caller.
// Entries are keyed by id + direction so offset shifts between pages never count twice.
// A refund carries the id of the charge it returns, so only refunds of AXF charges reduce claims.
async function readLedger() {
  const charges = new Map();
  const refunds = new Map();
  for (let page = 0; page < MAX_PAGES; page++) {
    const { transactions = [] } = await tg("getStarTransactions", { offset: page * PAGE, limit: PAGE });
    for (const t of transactions) {
      const s = t.source;
      if (s?.type === "user" && typeof s.invoice_payload === "string" && s.invoice_payload.startsWith(PAYLOAD_PREFIX)) {
        charges.set(t.id, { uid: String(s.user?.id), amount: t.amount, payload: s.invoice_payload });
      }
      const r = t.receiver;
      if (r?.type === "user") refunds.set(t.id, { uid: String(r.user?.id), amount: t.amount });
    }
    if (transactions.length < PAGE) break;
  }
  const perUser = new Map();
  for (const [id, c] of charges) {
    if (!isAxfPayload(c.payload, c.uid)) continue;
    const u = perUser.get(c.uid) || { stars: 0, payments: 0 };
    const refund = refunds.get(id);
    if (refund && refund.uid === c.uid) {
      u.stars += Math.max(0, c.amount - refund.amount);
    } else {
      u.stars += c.amount;
      u.payments++;
    }
    perUser.set(c.uid, u);
  }
  return perUser;
}

async function ledger() {
  if (ledgerCache.value && Date.now() - ledgerCache.at < LEDGER_TTL_MS) return ledgerCache.value;
  if (ledgerCache.pending) return ledgerCache.pending;
  ledgerCache.pending = readLedger()
    .then(value => { ledgerCache = { at: Date.now(), value, pending: null }; return value; })
    .catch(e => { ledgerCache.pending = null; if (ledgerCache.value) return ledgerCache.value; throw e; });
  return ledgerCache.pending;
}

async function axfClaims(uid, { fresh = false } = {}) {
  if (fresh) ledgerCache = { at: 0, value: ledgerCache.value, pending: ledgerCache.pending };
  const { stars = 0, payments = 0 } = (await ledger()).get(String(uid)) || {};
  return { stars, payments, axf: stars * AXF_PER_STAR, onchain: Boolean(AXF_MINTER), minter: AXF_MINTER || null };
}

function axfInvoice(chatId, uid, stars) {
  return tg("sendInvoice", {
    chat_id: chatId,
    title: "AXF mit Stars kaufen",
    description: `${stars * AXF_PER_STAR} AXF fuer ${stars} Stars (1 Star = ${AXF_PER_STAR} AXF). ${
      AXF_MINTER ? "Lieferung an deine TON-Wallet." : "Wird reserviert und nach dem AXF-Deploy an deine TON-Wallet geliefert."
    }`,
    payload: payloadFor(uid),
    currency: "XTR",
    prices: [{ label: `${stars * AXF_PER_STAR} AXF`, amount: stars }],
  });
}

module.exports = { AXF_PER_STAR, AXF_MINTER, payloadFor, isAxfPayload, axfClaims, axfInvoice };
