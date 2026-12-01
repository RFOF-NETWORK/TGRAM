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

module.exports = { issuePayload, verifyProof, readSession, OWNER_DOMAIN };
