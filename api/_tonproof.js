// TON Connect ton_proof verification and the owner admin session.
// Admin = the wallet that satoramy-on.ton resolves to, proven by a signature checked here on the server.
const crypto = require("crypto");
const { Address, Cell, loadStateInit } = require("@ton/core");
const { signVerify } = require("@ton/crypto");

const OWNER_DOMAIN = process.env.TGRAM_OWNER_DOMAIN || "satoramy-on.ton";
const OWNER_FALLBACK = "UQDk-1Gqc4YIC22LTAAZLxomhkyp-V52B0yaeHgmk3t9Lli6";
const ALLOWED_DOMAINS = ["rfof-network.github.io", "tgram-tau.vercel.app"];
const PAYLOAD_TTL_MS = 10 * 60 * 1000;
const PROOF_MAX_AGE_S = 15 * 60;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function secret() {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  if (!token) throw new Error("server_not_configured");
  return crypto.createHmac("sha256", "tgram-owner-session").update(token).digest();
}

const b64u = buf => Buffer.from(buf).toString("base64url");
const sign = data => b64u(crypto.createHmac("sha256", secret()).update(data).digest());
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function issuePayload() {
  const body = crypto.randomBytes(16).toString("hex") + Date.now().toString(36);
  return body + "." + sign("payload:" + body);
}

function payloadValid(payload) {
  const [body, mac] = String(payload || "").split(".");
  if (!body || !mac || body.length > 64 || !safeEqual(mac, sign("payload:" + body))) return false;
  return Date.now() - parseInt(body.slice(32), 36) < PAYLOAD_TTL_MS;
}

let ownerCache = { raw: null, at: 0 };
async function ownerRaw() {
  if (ownerCache.raw && Date.now() - ownerCache.at < 10 * 60 * 1000) return ownerCache.raw;
  let raw = null;
  try {
    const r = await fetch(`https://tonapi.io/v2/dns/${encodeURIComponent(OWNER_DOMAIN)}/resolve`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) raw = (await r.json())?.wallet?.address || null;
  } catch {}
  raw = Address.parse(raw || OWNER_FALLBACK).toRawString();
  ownerCache = { raw, at: Date.now() };
  return raw;
}

// Wallet v3/v4 data: seqno(32) subwallet(32) pubkey(256). Wallet v5: flag(1) seqno(32) walletId(32) pubkey(256).
// The stateInit must hash to the address, so every candidate key really belongs to that wallet.
function keysFromStateInit(stateInitB64, address) {
  const cell = Cell.fromBase64(stateInitB64);
  if (!cell.hash().equals(address.hash)) return [];
  const init = loadStateInit(cell.beginParse());
  if (!init.data) return [];
  const keys = [];
  for (const skip of [64, 65]) {
    try {
      const s = init.data.beginParse();
      s.skip(skip);
      keys.push(s.loadBuffer(32));
    } catch {}
  }
  return keys;
}

async function keyFromChain(rawAddress) {
  try {
    const r = await fetch(`https://tonapi.io/v2/wallet/${encodeURIComponent(rawAddress)}/get-public-key`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return [];
    const key = Buffer.from(String((await r.json())?.public_key || ""), "hex");
    return key.length === 32 ? [key] : [];
  } catch {
    return [];
  }
}

function proofMessageHash(address, proof) {
  const wc = Buffer.alloc(4);
  wc.writeInt32BE(address.workChain);
  const domain = Buffer.from(String(proof.domain.value));
  const domainLen = Buffer.alloc(4);
  domainLen.writeUInt32LE(domain.length);
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64LE(BigInt(proof.timestamp));
  const msg = Buffer.concat([Buffer.from("ton-proof-item-v2/"), wc, address.hash, domainLen, domain, ts, Buffer.from(String(proof.payload))]);
  const msgHash = crypto.createHash("sha256").update(msg).digest();
  return crypto.createHash("sha256").update(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), msgHash])).digest();
}

async function verifyProof({ address, network, walletStateInit, proof }) {
  if (!proof || !proof.domain || !proof.signature || !proof.payload) return { ok: false, error: "proof_missing" };
  if (String(network) !== "-239") return { ok: false, error: "mainnet_only" };
  if (!ALLOWED_DOMAINS.includes(String(proof.domain.value))) return { ok: false, error: "domain_not_allowed" };
  if (Number(proof.domain.lengthBytes) !== Buffer.byteLength(String(proof.domain.value))) return { ok: false, error: "domain_invalid" };
  if (Math.abs(Date.now() / 1000 - Number(proof.timestamp)) > PROOF_MAX_AGE_S) return { ok: false, error: "proof_expired" };
  if (!payloadValid(proof.payload)) return { ok: false, error: "payload_invalid" };

  let addr;
  try { addr = Address.parse(String(address)); } catch { return { ok: false, error: "address_invalid" }; }

  let keys = [];
  try { if (walletStateInit) keys = keysFromStateInit(String(walletStateInit), addr); } catch {}
  if (!keys.length) keys = await keyFromChain(addr.toRawString());
  if (!keys.length) return { ok: false, error: "public_key_unavailable" };

  const signature = Buffer.from(String(proof.signature), "base64");
  const hash = proofMessageHash(addr, proof);
  if (signature.length !== 64 || !keys.some(k => signVerify(hash, signature, k))) return { ok: false, error: "signature_invalid" };

  // Single use: the lease outlives the payload TTL, so a replayed proof is rejected. Fails closed.
  const payloadId = String(proof.payload).slice(0, 32);
  if (!(await require("./_userdb").takeLease(`tonproof_${payloadId}`, "used", Math.ceil(PROOF_MAX_AGE_S + PAYLOAD_TTL_MS / 1000)))) {
    return { ok: false, error: "payload_used" };
  }

  const raw = addr.toRawString();
  const role = raw === (await ownerRaw()) ? "owner" : "user";
  return { ok: true, role, address: raw, session: issueSession(raw, role) };
}

function issueSession(raw, role) {
  const body = b64u(JSON.stringify({ a: raw, r: role, e: Date.now() + SESSION_TTL_MS }));
  return body + "." + sign("session:" + body);
}

function readSession(token) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac || body.length > 400 || !safeEqual(mac, sign("session:" + body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString());
    return Date.now() < Number(s.e) ? { address: s.a, role: s.r, expires: s.e } : null;
  } catch {
    return null;
  }
}

// A proven wallet is stored for the Telegram user (initData) and/or the Supabase profile (accessToken).
// Only this server path writes ton_address; the profiles trigger rejects every other writer.
async function supabaseUserId(accessToken) {
  const base = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !anon || !accessToken) return null;
  const r = await fetch(`${base}/auth/v1/user`, { headers: { apikey: anon, authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === "string" ? u.id : null;
}

async function linkWallet(raw, { initData, accessToken } = {}) {
  const userdb = require("./_userdb");
  const { verifyInitData } = require("./extension");
  const tgUser = initData ? verifyInitData(String(initData)) : null;
  if (tgUser?.id) {
    await userdb.touchUser(tgUser);
    await userdb.setData(tgUser.id, "wallet_verified", raw);
  }
  if (accessToken) {
    const uid = await supabaseUserId(String(accessToken));
    if (!uid) return { ok: false, status: 401, error: "login_required" };
    try {
      await userdb.rest("profiles?on_conflict=id", { method: "POST", prefer: "resolution=merge-duplicates", body: { id: uid, ton_address: raw } });
    } catch (e) {
      return { ok: false, status: 409, error: String(e.message).includes("409") ? "wallet_taken" : "link_failed" };
    }
  }
  return { ok: true };
}

const rawOf = a => { try { return Address.parse(String(a || "")).toRawString().toLowerCase(); } catch { return ""; } };

async function verifiedWallet(uid) {
  const userdb = require("./_userdb");
  const v = await userdb.getData(uid, "wallet_verified").catch(() => null);
  const text = v?.value?.text;
  return text ? rawOf(text) : null;
}

// A wallet proven outside Telegram resumes the Telegram account that proved the same wallet inside Telegram.
// Ambiguous links (one wallet on several accounts) resume nothing.
// The owner wallet (satoramy-on.ton, role "owner") resumes the admin Telegram account even if it was never
// proven inside Telegram, so the admin session shows in every browser.
const ADMIN_USERNAME = (process.env.TGRAM_ADMIN_USERNAME || "satoramy").toLowerCase();
async function telegramUserForWallet(raw, role) {
  const wallet = rawOf(raw);
  if (!wallet) return null;
  const userdb = require("./_userdb");
  const rows = await userdb.rest(`tg_user_data?key=eq.wallet_verified&value->>text=eq.${encodeURIComponent(wallet)}&select=tg_id&limit=2`);
  if (!Array.isArray(rows) || rows.length > 1) return null;
  let tgId = rows.length === 1 ? Number(rows[0].tg_id) : null;
  if (!tgId && role === "owner") {
    const admins = await userdb.rest(`tg_users?username=ilike.${encodeURIComponent(ADMIN_USERNAME)}&select=tg_id&limit=2`);
    if (!Array.isArray(admins) || admins.length !== 1) return null;
    tgId = Number(admins[0].tg_id);
    await userdb.setData(tgId, "wallet_verified", wallet);
  }
  if (!tgId) return null;
  const [u] = await userdb.rest(`tg_users?tg_id=eq.${tgId}&select=tg_id,first_name,username`);
  return u ? { id: Number(u.tg_id), first_name: u.first_name || "", username: u.username || "" } : null;
}

// /api/tonproof (rewritten to /api/profile?__route=tonproof), used by login.html.
const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method === "GET") return res.status(200).json({ payload: issuePayload() });
  if (req.method !== "POST") return res.status(405).end();

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {}; }
  catch { return res.status(400).json({ error: "invalid_json" }); }

  try {
    const account = body.account || {};
    const out = await verifyProof({ address: account.address, network: account.chain, walletStateInit: account.walletStateInit, proof: body.proof });
    if (!out.ok) return res.status(401).json({ error: "ton_proof_invalid", reason: out.error });
    const link = await linkWallet(out.address, body);
    if (!link.ok) return res.status(link.status).json({ error: link.error });
    return res.status(200).json({ ok: true, address: out.address, owner: out.role === "owner" });
  } catch (e) {
    console.error("tonproof", e.message);
    return res.status(500).json({ error: "tonproof_failed" });
  }
}

module.exports = { issuePayload, verifyProof, readSession, linkWallet, verifiedWallet, telegramUserForWallet, handler, OWNER_DOMAIN };
