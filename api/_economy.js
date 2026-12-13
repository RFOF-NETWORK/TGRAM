// TGRAM Economy: shared by /api/telegram (bot) and /api/copilot (website).
// Credits are derived from on-chain payments to the TGRAM vault whose comment is
// "TGRAM:<telegram-id or wallet>". AI and commands are free; paid credits are value support.

const OWNER_ADDRESS = "UQDk-1Gqc4YIC22LTAAZLxomhkyp-V52B0yaeHgmk3t9Lli6";
// Widerstand: beide Owner-Adressen sind festcodierte Chefs. Zahlungen laufen immer auf
// OWNER_ADDRESS (satoramy-on.ton); die zweite Adresse ist die Oekosystem-Owner-Wallet.
const OWNER_ADDRESSES = new Set([
  "UQDk-1Gqc4YIC22LTAAZLxomhkyp-V52B0yaeHgmk3t9Lli6", // satoramy-on.ton
  "UQBC897o_c95hU1CH0ehymckpE4m1C8wbn0EzMHnJC-_BpKW", // rfof-network-on.ton
]);
// UQAHf2mw... was set as vault but does not belong to the owner; never route payments there.
const FOREIGN_ADDRESSES = new Set(["UQAHf2mwKFjEprwz5fBS5k5brROrldthRCz-CVi5eVm95EuN"]);
const envVault = (process.env.TON_MULTISIG_VAULT || "").trim();
const VAULT = envVault && !FOREIGN_ADDRESSES.has(envVault) ? envVault : OWNER_ADDRESS;
const TONCENTER = "https://toncenter.com/api/v3";
const { AsyncLocalStorage } = require("async_hooks");
const requestScope = new AsyncLocalStorage();
// Vercel injects the OIDC token per request; keep it request-scoped instead of writing process.env.
const withRequest = (req, fn) => requestScope.run({ oidc: req.headers["x-vercel-oidc-token"] || "" }, fn);
const { latestTx } = require("./_liteserver");
const { extensionAddress } = require("./_botwallet");

// New payments and sale links go only to the Extension wallet. The legacy vault is still read
// so credits from earlier payments keep counting, but it is never offered as a payment target.
async function ledgerAddresses() {
  const ext = await extensionAddress().catch(() => null);
  return [...new Set([ext, VAULT].filter(Boolean))];
}

const PRICING = {
  creditsPerTon: 100,        // 1 TON  -> 100 credits
  creditsPerJetton: 1,       // 1 Jetton (NEC/BBC/AXF) -> 1 credit
  // AI, commands and game are free by default; credits are an optional value boost.
  // Set TGRAM_COST_AI / TGRAM_COST_COMMAND / TGRAM_COST_GAME > 0 to re-enable paid usage.
  cost: {
    ai: Number(process.env.TGRAM_COST_AI || 0),
    command: Number(process.env.TGRAM_COST_COMMAND || 0),
    game: Number(process.env.TGRAM_COST_GAME || 0),
  },
  dexFeePercent: 1,          // 1 % platform fee on DEX swaps
  // Every pool inflow is split into four equal quarters (sum = 100 %).
  poolSplitPercent: { payout: 25, lockedForever: 25, stonfiLiquidity: 25, treasury: 25 },
};

const userdb = require("./_userdb");

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// Toncenter without an API key allows 1 request/second and answers the rest with 429.
async function fetchJson(url, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { accept: "application/json" } });
    if (r.status === 429 && attempt < retries) { await sleep(1100 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error(`fetch ${r.status}`);
    return r.json();
  }
}

const VAULT_TTL_MS = 30_000;
const txCaches = new Map();
// One shared fetch per address per 30 s, used by every ledger and footer lookup.
async function vaultTransactions(address = VAULT) {
  const c = txCaches.get(address) || { at: 0, value: null, pending: null };
  txCaches.set(address, c);
  if (c.value && Date.now() - c.at < VAULT_TTL_MS) return c.value;
  if (c.pending) return c.pending;
  c.pending = fetchJson(`${TONCENTER}/transactions?account=${encodeURIComponent(address)}&limit=256&sort=desc`)
    .then((d) => { Object.assign(c, { at: Date.now(), value: d.transactions || [], pending: null }); return c.value; })
    .catch((e) => { c.pending = null; if (c.value) return c.value; throw e; });
  return c.pending;
}

const toHex = (hash) => {
  if (!hash) return "";
  if (/^[0-9a-f]{64}$/i.test(hash)) return hash.toLowerCase();
  return Buffer.from(hash.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("hex");
};

const explorerLinks = (hash) => {
  const hex = toHex(hash);
  return hex ? { tonviewer: `https://tonviewer.com/transaction/${hex}`, tonscan: `https://tonscan.org/tx/${hex}` } : null;
};

const accountLinks = (address) =>
  address ? { tonviewer: `https://tonviewer.com/${address}`, tonscan: `https://tonscan.org/address/${address}` } : null;

// Only jetton masters listed in TGRAM_CREDIT_JETTONS (comma-separated) buy credits;
// anyone can mint a worthless jetton, so unlisted ones never count.
const rawAddress = (a) => {
  try { return require("@ton/core").Address.parse(String(a || "")).toRawString().toLowerCase(); } catch { return ""; }
};
const CREDIT_JETTONS = new Set(String(process.env.TGRAM_CREDIT_JETTONS || "").split(",").map(rawAddress).filter(Boolean));
const LEDGER_TTL_MS = 60_000;
const ledgerCache = new Map();

// Every vault payment tagged "TGRAM:<subject>", newest first, with its network fee.
async function ledger(subject) {
  const hit = ledgerCache.get(subject);
  if (hit && Date.now() - hit.at < LEDGER_TTL_MS) return hit.value;
  const tag = `TGRAM:${subject}`;
  const txs = [];
  let credits = 0;
  for (const address of await ledgerAddresses()) {
    try {
      for (const t of await vaultTransactions(address)) {
        const msg = t.in_msg || {};
        const comment = msg.message_content?.decoded?.comment || "";
        if (comment.trim() !== tag) continue;
        const amount = Number(msg.value || 0) / 1e9;
        credits += amount * PRICING.creditsPerTon;
        txs.push({ hash: toHex(t.hash), token: "TON", amount, fee: Number(t.total_fees || 0) / 1e9, utime: t.now || 0 });
      }
    } catch {}
    try {
      const jt = await fetchJson(`${TONCENTER}/jetton/transfers?owner_address=${encodeURIComponent(address)}&direction=in&limit=256&sort=desc`);
      for (const j of jt.jetton_transfers || []) {
        const comment = j.comment || j.forward_payload_comment || "";
        if (String(comment).trim() !== tag) continue;
        if (!CREDIT_JETTONS.has(rawAddress(j.jetton_master))) continue;
        const amount = Number(j.amount || 0) / 1e9;
        credits += amount * PRICING.creditsPerJetton;
        txs.push({ hash: toHex(j.transaction_hash), token: "Jetton", amount, fee: null, utime: j.transaction_now || 0 });
      }
    } catch {}
  }
  // Toncenter only returns the latest window, so every seen payment is stored and the
  // balance is summed from the stored rows; older payments never drop out of the total.
  try {
    if (txs.length) {
      await userdb.rest("tg_paid_ledger?on_conflict=tx_hash,token", {
        method: "POST",
        prefer: "resolution=ignore-duplicates",
        body: txs.map(t => ({
          tx_hash: t.hash, token: t.token, subject, amount: t.amount, fee: t.fee, utime: t.utime,
          credits: t.amount * (t.token === "TON" ? PRICING.creditsPerTon : PRICING.creditsPerJetton),
        })),
      });
    }
    const rows = await userdb.rest(`tg_paid_ledger?subject=eq.${encodeURIComponent(subject)}&select=tx_hash,token,amount,fee,utime,credits&order=utime.desc`);
    if (Array.isArray(rows)) {
      credits = rows.reduce((s, r) => s + Number(r.credits || 0), 0);
      txs.length = 0;
      for (const r of rows) txs.push({ hash: r.tx_hash, token: r.token, amount: Number(r.amount), fee: r.fee == null ? null : Number(r.fee), utime: Number(r.utime) });
    }
  } catch {}
  txs.sort((a, b) => b.utime - a.utime);
  const value = { credits: Math.floor(credits), txs };
  ledgerCache.set(subject, { at: Date.now(), value });
  return value;
}

async function paidCredits(subject) {
  return (await ledger(subject)).credits;
}

// Telegram Stars (XTR) paid to @toncoing_bot. Telegram keeps the ledger, so no DB is needed:
// getStarTransactions lists every incoming Star payment with the paying user.
const STARS_PER_CREDIT = 1;
async function starCredits(subject) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !/^\d+$/.test(subject)) return 0;
  let stars = 0;
  try {
    for (let offset = 0; offset < 1000; offset += 100) {
      const r = await fetch(`https://api.telegram.org/bot${token}/getStarTransactions?offset=${offset}&limit=100`);
      const d = await r.json();
      const list = d.result?.transactions || [];
      for (const t of list) {
        if (t.source?.type === "user" && String(t.source.user?.id) === subject && t.source.invoice_payload === `TGRAM:${subject}`) stars += t.amount || 0;
      }
      if (list.length < 100) break;
    }
  } catch {}
  return Math.floor(stars / STARS_PER_CREDIT);
}

async function balance(subject) {
  const [ton, stars] = await Promise.all([paidCredits(subject), starCredits(subject)]);
  const paid = ton + stars;
  const [row] = await userdb.rest(`tg_credit_usage?subject=eq.${encodeURIComponent(subject)}&select=used`).catch(() => []);
  const used = Number(row?.used || 0);
  return { paid, stars, used, available: Math.max(0, paid - used) };
}

async function charge(subject, kind) {
  const cost = PRICING.cost[kind] ?? 0;
  if (cost <= 0) return { ok: true, cost: 0, free: true };
  const b = await balance(subject);
  const ok = await userdb.chargeCredits(subject, cost, b.paid).catch(() => false);
  if (!ok) return { ok: false, cost, ...b };
  return { ok: true, cost, ...b, used: b.used + cost, available: Math.max(0, b.available - cost) };
}

async function paymentLink(subject, ton = 1) {
  const ext = await extensionAddress().catch(() => null);
  if (!ext) return null;
  return `ton://transfer/${ext}?amount=${Math.round(ton * 1e9)}&text=${encodeURIComponent(`TGRAM:${subject}`)}`;
}

async function askAI(prompt, extension, opts = {}) {
  const base = "Du bist TGRAM Copilot fuer TON, NEC, BBC und AXF auf der TGRAM Plattform. Antworte kurz und praezise auf Deutsch.";
  const persona = extension?.persona
    ? `${base}\nDu laeufst als KI-Extension "${extension.name}" eines Nutzers. Persona des Nutzers:\n${extension.persona}`
    : base;
  const system = opts.system || (opts.context ? `${persona}\n${opts.context}` : persona);
  // Guests (unverified) use only the public keyless model, never the project's AI Gateway credentials.
  const token = opts.guest ? null : opts.oidc || requestScope.getStore()?.oidc || process.env.VERCEL_OIDC_TOKEN || process.env.AI_GATEWAY_API_KEY;
  const messages = [{ role: "system", content: system }, { role: "user", content: prompt }];
  if (token) {
    const models = [process.env.TGRAM_AI_MODEL || "openai/gpt-5-mini", "google/gemini-2.5-flash", "anthropic/claude-haiku-4.5"];
    for (const model of models) {
      try {
        const r = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ model, messages }),
        });
        if (r.ok) {
          const text = (await r.json()).choices?.[0]?.message?.content;
          if (text) return text;
        }
      } catch {}
    }
  }
  if (opts.private) return "Die KI ist gerade nicht erreichbar. Private Inhalte werden nicht an Drittanbieter gesendet.";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch("https://text.pollinations.ai/openai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "openai", messages }),
      });
      const text = r.ok ? (await r.json()).choices?.[0]?.message?.content : "";
      if (text && !RATE_LIMIT_TEXT.test(text)) return text.trim();
    } catch {}
    await new Promise((done) => setTimeout(done, 4000 * (attempt + 1)));
  }
  return "Die KI ist gerade ueberlastet. Bitte schick die Nachricht in ein paar Sekunden noch einmal.";
}

const RATE_LIMIT_TEXT = /limit reached|rate limit|pollinations\.ai\/?\?ref|get unlimited/i;

// Latest vault transaction, which is not necessarily a payment for AI usage.
async function botLatestTx() {
  const address = (await extensionAddress().catch(() => null)) || VAULT;
  const lite = await latestTx(address);
  if (lite) return lite;
  try {
    const t = (await vaultTransactions(address))[0];
    if (t) return { hash: t.hash, utime: t.now, fee: Number(t.total_fees || 0) / 1e9 };
  } catch {}
  const d = await fetchJson(`https://tonapi.io/v2/blockchain/accounts/${encodeURIComponent(address)}/transactions?limit=1`, 1);
  const t = (d.transactions || [])[0];
  return t ? { hash: t.hash, utime: t.utime, fee: Number(t.total_fees || 0) / 1e9 } : null;
}

// Temporary per-instance interaction points; these are not Telegram Stars or on-chain assets.
const AI_REWARD_STARS = Number(process.env.TGRAM_AI_REWARD_STARS || 1);
const rewards = new Map();
function rewardAI(subject) {
  const total = (rewards.get(subject) || 0) + AI_REWARD_STARS;
  rewards.set(subject, total);
  return { earned: AI_REWARD_STARS, total };
}

module.exports = { PRICING, balance, charge, paymentLink, extensionAddress, askAI, VAULT, ledger, explorerLinks, accountLinks, botLatestTx, rewardAI, withRequest };
