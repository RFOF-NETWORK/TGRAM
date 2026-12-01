// TON Connect ton_proof: the wallet signs a server-issued payload, so a linked or owner
// address is only accepted after the wallet itself proved it holds the key.
// GET  ?op=payload         -> { payload }
// POST { account, proof, initData?, accessToken? } -> { ok, address, owner }
const crypto = require("crypto");
const { Address, Cell, loadStateInit, contractAddress } = require("@ton/core");
const { signVerify } = require("@ton/crypto");
const { TonClient } = require("@ton/ton");
const userdb = require("./_userdb");
const { verifyInitData } = require("./extension");

const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
const ALLOWED_DOMAINS = new Set(["rfof-network.github.io", "tgram-tau.vercel.app"]);
const MAX_AGE_S = 24 * 60 * 60;
const client = new TonClient({ endpoint: "https://toncenter.com/api/v2/jsonRPC" });

const secret = () => crypto.createHash("sha256").update(`tonproof:${process.env.TELEGRAM_BOT_TOKEN || ""}`).digest();
const mac = ts => crypto.createHmac("sha256", secret()).update(ts).digest("hex").slice(0, 32);

function issuePayload() {
  const ts = Math.floor(Date.now() / 1000).toString(16).padStart(16, "0");
  return ts + mac(ts);
}

function payloadValid(p) {
  if (!/^[0-9a-f]{48}$/.test(String(p || ""))) return false;
  const ts = p.slice(0, 16);
  const expected = Buffer.from(mac(ts));
  const given = Buffer.from(p.slice(16));
  if (!crypto.timingSafeEqual(expected, given)) return false;
  return Math.floor(Date.now() / 1000) - parseInt(ts, 16) <= MAX_AGE_S;
}

const rawOf = a => { try { return Address.parse(String(a || "")).toRawString().toLowerCase(); } catch { return ""; } };

async function publicKeysFor(address, stateInitB64) {
  const keys = [];
  try {
    const r = await client.runMethod(address, "get_public_key");
    keys.push(Buffer.from(r.stack.readBigNumber().toString(16).padStart(64, "0"), "hex"));
  } catch {}
  if (!keys.length && stateInitB64) {
    try {
      const init = loadStateInit(Cell.fromBase64(stateInitB64).beginParse());
      if (!contractAddress(address.workChain, init).equals(address) || !init.data) return keys;
      // v3/v4: seqno(32) subwallet(32) key(256); v5r1: flag(1) seqno(32) walletId(32) key(256).
      for (const skip of [64, 65]) {
        try {
          const s = init.data.beginParse();
          s.skip(skip);
          keys.push(s.loadBuffer(32));
        } catch {}
      }
    } catch {}
  }
  return keys;
}

async function verifyProof(account, proof) {
  if (!account || !proof || !payloadValid(proof.payload)) return null;
  let address;
  try { address = Address.parse(String(account.address)); } catch { return null; }
  const domain = String(proof.domain?.value || "");
  if (!ALLOWED_DOMAINS.has(domain) || Number(proof.domain?.lengthBytes) !== Buffer.byteLength(domain)) return null;
  const ts = Number(proof.timestamp);
  if (!Number.isSafeInteger(ts) || Math.abs(Date.now() / 1000 - ts) > MAX_AGE_S) return null;

  const wc = Buffer.alloc(4); wc.writeInt32BE(address.workChain);
  const dl = Buffer.alloc(4); dl.writeUInt32LE(Buffer.byteLength(domain));
  const tsb = Buffer.alloc(8); tsb.writeBigUInt64LE(BigInt(ts));
  const message = Buffer.concat([Buffer.from("ton-proof-item-v2/"), wc, address.hash, dl, Buffer.from(domain), tsb, Buffer.from(proof.payload)]);
  const full = crypto.createHash("sha256").update(Buffer.concat([
    Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), crypto.createHash("sha256").update(message).digest(),
  ])).digest();
  const signature = Buffer.from(String(proof.signature || ""), "base64");
  if (signature.length !== 64) return null;

  for (const key of await publicKeysFor(address, account.walletStateInit)) {
    if (key.length === 32 && signVerify(full, signature, key)) return address.toRawString().toLowerCase();
  }
  return null;
}

async function supabaseUserId(accessToken) {
  const base = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !anon || !accessToken) return null;
  const r = await fetch(`${base}/auth/v1/user`, { headers: { apikey: anon, authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === "string" ? u.id : null;
}

module.exports = async (req, res) => {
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
    const address = await verifyProof(body.account, body.proof);
    if (!address) return res.status(401).json({ error: "ton_proof_invalid" });

    const owner = rawOf(process.env.TGRAM_OWNER_RAW_PREFIX) === address;
    const tgUser = body.initData ? verifyInitData(String(body.initData)) : null;
    if (tgUser?.id) {
      await userdb.touchUser(tgUser);
      await userdb.setData(tgUser.id, "wallet_verified", address);
    }
    if (body.accessToken) {
      const uid = await supabaseUserId(String(body.accessToken));
      if (!uid) return res.status(401).json({ error: "login_required" });
      try {
        await userdb.rest("profiles?on_conflict=id", { method: "POST", prefer: "resolution=merge-duplicates", body: { id: uid, ton_address: address } });
      } catch (e) {
        return res.status(409).json({ error: String(e.message).includes("409") ? "wallet_taken" : "link_failed" });
      }
    }
    return res.status(200).json({ ok: true, address, owner });
  } catch (e) {
    console.error("tonproof", e.message);
    return res.status(500).json({ error: "tonproof_failed" });
  }
};

module.exports.verifiedWallet = async uid => {
  const v = await userdb.getData(uid, "wallet_verified").catch(() => null);
  const text = v?.value?.text;
  return text ? rawOf(text) : null;
};
