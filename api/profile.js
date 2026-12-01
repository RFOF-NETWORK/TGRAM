// Linked accounts on external portals plus public/private profile visibility.
// Links are stored per Telegram user; other users can read them only while the profile is public.
const crypto = require("crypto");
const userdb = require("./_userdb");
const { verifyInitData, issueWebSession } = require("./extension");
const tonproof = require("./_tonproof");

const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
const MAX_LINKS = 12;
const USERNAME_RE = /^[A-Za-z0-9_]{4,32}$/;

const PROVIDERS = [
  { id: "github", label: "GitHub", hosts: ["github.com"] },
  { id: "telegram", label: "Telegram", hosts: ["t.me", "telegram.me"] },
  { id: "x", label: "X", hosts: ["x.com", "twitter.com"] },
  { id: "tonviewer", label: "TON Wallet", hosts: ["tonviewer.com", "tonscan.org"] },
  { id: "getgems", label: "Getgems", hosts: ["getgems.io"] },
  { id: "fragment", label: "Fragment", hosts: ["fragment.com"] },
  { id: "discord", label: "Discord", hosts: ["discord.gg", "discord.com"] },
  { id: "youtube", label: "YouTube", hosts: ["youtube.com", "youtu.be"] },
  { id: "linkedin", label: "LinkedIn", hosts: ["linkedin.com"] },
  { id: "vercel", label: "Vercel", hosts: ["vercel.app", "vercel.com"] },
  { id: "huggingface", label: "Hugging Face", hosts: ["huggingface.co"] },
  { id: "website", label: "Website", hosts: null },
];
const providerById = new Map(PROVIDERS.map(p => [p.id, p]));
const publicProviders = PROVIDERS.map(({ id, label }) => ({ id, label }));

function normalizeUrl(provider, raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.href.length > 200) return null;
  const host = u.hostname.toLowerCase();
  if (provider.hosts && !provider.hosts.some(h => host === h || host.endsWith("." + h))) return null;
  u.hash = "";
  return u.href;
}

async function readJson(uid, key, fallback) {
  const row = await userdb.getData(uid, key);
  try {
    return row?.value?.text ? JSON.parse(row.value.text) : fallback;
  } catch {
    return fallback;
  }
}

const readLinks = async uid => {
  const stored = await readJson(uid, "linked_accounts", []);
  if (!Array.isArray(stored)) return [];
  return stored
    .filter(l => l && providerById.has(l.provider))
    .map(l => ({ ...l, url: normalizeUrl(providerById.get(l.provider), l.url) }))
    .filter(l => l.url);
};
const readPublic = async uid => (await readJson(uid, "profile_public", false)) === true;
const withLabels = links => links.map(l => ({ ...l, label: providerById.get(l.provider).label }));

// Real logins: Supabase Auth handles the provider sign-in; we only accept the result
// when it carries a one-time nonce issued to a verified Telegram user.
const OAUTH_PROVIDERS = {
  github: { label: "GitHub", supabase: "github" },
  google: { label: "Google", supabase: "google" },
  microsoft: { label: "Microsoft", supabase: "azure" },
};
const OAUTH_TTL_MS = 10 * 60 * 1000;
const NONCE_RE = /^[a-f0-9]{32}$/;
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const readIdentities = async uid => (await readJson(uid, "identities", [])).filter(i => OAUTH_PROVIDERS[i.provider]);

// The browser finishing the link must be signed in as the same TGRAM account that started it,
// so a forwarded login link can never attach someone else's provider account.
async function finishOAuth(nonce, accessToken, initData) {
  if (!NONCE_RE.test(nonce) || !accessToken || accessToken.length > 4096) return { ok: false, error: "bad_request" };
  const user = verifyInitData(initData);
  if (!user?.id) return { ok: false, error: "telegram_login_required" };
  const key = `oauth_${nonce}`;
  const [row] = await userdb.rest(`tg_user_data?key=eq.${key}&select=tg_id,value`);
  if (!row) return { ok: false, error: "nonce_unknown" };
  if (String(row.tg_id) !== String(user.id)) return { ok: false, error: "wrong_account" };
  const consumed = await userdb.rest(`tg_user_data?tg_id=eq.${row.tg_id}&key=eq.${key}`, { method: "DELETE", prefer: "return=representation" });
  if (!Array.isArray(consumed) || !consumed.length) return { ok: false, error: "nonce_unknown" };
  let pending;
  try { pending = JSON.parse(row.value?.text || "{}"); } catch { pending = {}; }
  const provider = OAUTH_PROVIDERS[pending.provider];
  if (!provider || Date.now() > Number(pending.exp)) return { ok: false, error: "nonce_expired" };

  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return { ok: false, error: "token_invalid" };
  const sbUser = await r.json();
  const identity = (sbUser.identities || []).find(i => i.provider === provider.supabase);
  if (!identity) return { ok: false, error: "provider_mismatch" };
  const data = identity.identity_data || {};

  const entry = {
    provider: pending.provider,
    subject: String(identity.id || data.sub || "").slice(0, 128),
    email: String(data.email || sbUser.email || "").slice(0, 200),
    name: String(data.full_name || data.name || data.user_name || data.preferred_username || "").slice(0, 120),
    linked_at: new Date().toISOString(),
  };
  const identities = (await readIdentities(row.tg_id)).filter(i => i.provider !== entry.provider);
  identities.push(entry);
  await userdb.setData(row.tg_id, "identities", JSON.stringify(identities));
  return { ok: true, provider: provider.label, name: entry.name || entry.email };
}

async function state(uid) {
  return { ok: true, public: await readPublic(uid), links: withLabels(await readLinks(uid)), providers: publicProviders };
}

module.exports = async (req, res) => {
  if (req.query?.__route === "tonproof") return tonproof.handler(req, res);
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).end();

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch {
    return res.status(400).json({ error: "bad_json" });
  }
  if (body.action === "oauth_peek") {
    const nonce = String(body.nonce || "");
    if (!NONCE_RE.test(nonce)) return res.status(400).json({ ok: false, error: "bad_request" });
    try {
      const [row] = await userdb.rest(`tg_user_data?key=eq.oauth_${nonce}&select=tg_id`);
      if (!row) return res.status(404).json({ ok: false, error: "nonce_unknown" });
      const [u] = await userdb.rest(`tg_users?tg_id=eq.${Number(row.tg_id)}&select=username,first_name`);
      return res.status(200).json({ ok: true, account: u?.username ? `@${u.username}` : u?.first_name || "TGRAM-Account" });
    } catch (e) {
      console.error("profile oauth_peek", e.message);
      return res.status(500).json({ error: "oauth_failed" });
    }
  }

  // Browser login outside Telegram: the browser keeps a random secret; only its hash went into the bot link.
  // The bot stores the confirmation under weblogin_<hash>; it is consumed once here.
  if (body.action === "web_login_poll") {
    const secret = String(body.secret || "");
    if (!/^[a-f0-9]{64}$/.test(secret)) return res.status(400).json({ ok: false, error: "bad_request" });
    try {
      const key = `weblogin_${crypto.createHash("sha256").update(secret).digest("hex").slice(0, 32)}`;
      const [row] = await userdb.rest(`tg_user_data?key=eq.${key}&select=tg_id,value`);
      if (!row) return res.status(200).json({ ok: false, pending: true });
      const consumed = await userdb.rest(`tg_user_data?tg_id=eq.${Number(row.tg_id)}&key=eq.${key}`, { method: "DELETE", prefer: "return=representation" });
      if (!Array.isArray(consumed) || !consumed.length) return res.status(200).json({ ok: false, pending: true });
      let pending;
      try { pending = JSON.parse(row.value?.text || "{}"); } catch { pending = {}; }
      if (Date.now() > Number(pending.exp) || Number(pending.user?.id) !== Number(row.tg_id)) return res.status(400).json({ ok: false, error: "login_expired" });
      const session = issueWebSession(pending.user);
      const wallet = await tonproof.verifiedWallet(row.tg_id);
      return res.status(200).json({ ok: true, ...session, wallet });
    } catch (e) {
      console.error("profile web_login", e.message);
      return res.status(500).json({ error: "web_login_failed" });
    }
  }

  if (body.action === "wallet_payload" || body.action === "wallet_verify" || body.action === "wallet_session") {
    try {
      if (body.action === "wallet_payload") return res.status(200).json({ ok: true, payload: tonproof.issuePayload() });
      if (body.action === "wallet_session") {
        const session = tonproof.readSession(body.session);
        if (!session) return res.status(401).json({ ok: false, error: "session_invalid" });
        const out = { ok: true, ...session };
        // A server-signed wallet session outside Telegram resumes the linked Telegram account.
        if (body.wantWeb && !body.initData) {
          const tgUser = await tonproof.telegramUserForWallet(session.address, session.role);
          if (tgUser) out.web = issueWebSession(tgUser);
        }
        return res.status(200).json(out);
      }
      const out = await tonproof.verifyProof(body.wallet || {});
      if (out.ok && body.initData) await tonproof.linkWallet(out.address, { initData: body.initData });
      if (out.ok && !body.initData) {
        const tgUser = await tonproof.telegramUserForWallet(out.address, out.role);
        if (tgUser) out.web = issueWebSession(tgUser);
      }
      return res.status(out.ok ? 200 : 401).json(out);
    } catch (e) {
      console.error("profile wallet", e.message);
      return res.status(500).json({ error: "wallet_login_failed" });
    }
  }

  if (body.action === "oauth_finish") {
    try {
      const out = await finishOAuth(String(body.nonce || ""), String(body.accessToken || ""), String(body.initData || ""));
      return res.status(out.ok ? 200 : 400).json(out);
    } catch (e) {
      console.error("profile oauth_finish", e.message);
      return res.status(500).json({ error: "oauth_failed" });
    }
  }

  const user = verifyInitData(String(body.initData || ""));
  if (!user?.id) return res.status(401).json({ error: "telegram_login_required" });

  try {
    await userdb.touchUser(user);
    const action = body.action || "links";

    if (action === "links") return res.status(200).json(await state(user.id));

    if (action === "overview") {
      const [overview, base, identities, wallet] = await Promise.all([userdb.myOverview(user.id), state(user.id), readIdentities(user.id), tonproof.verifiedWallet(user.id)]);
      return res.status(200).json({ ...base, overview: { ...overview, keys: overview.keys.filter(k => !k.startsWith("oauth_") && !k.startsWith("weblogin_")) }, identities, wallet });
    }

    if (action === "oauth_start") {
      const provider = OAUTH_PROVIDERS[String(body.provider || "")];
      if (!provider) return res.status(400).json({ error: "bad_provider" });
      const nonce = crypto.randomBytes(16).toString("hex");
      await userdb.setData(user.id, `oauth_${nonce}`, JSON.stringify({ provider: body.provider, exp: Date.now() + OAUTH_TTL_MS }));
      return res.status(200).json({ ok: true, nonce, supabaseProvider: provider.supabase });
    }

    if (action === "identity_unlink") {
      const identities = (await readIdentities(user.id)).filter(i => i.provider !== String(body.provider || ""));
      await userdb.setData(user.id, "identities", JSON.stringify(identities));
      return res.status(200).json({ ok: true, identities });
    }

    if (action === "visibility") {
      await userdb.setData(user.id, "profile_public", JSON.stringify(body.public === true));
      return res.status(200).json(await state(user.id));
    }

    if (action === "link") {
      const provider = providerById.get(String(body.provider || ""));
      if (!provider) return res.status(400).json({ error: "bad_provider" });
      const url = normalizeUrl(provider, body.url);
      if (!url) return res.status(400).json({ error: "bad_url" });
      const links = (await readLinks(user.id)).filter(l => l.provider !== provider.id);
      if (links.length >= MAX_LINKS) return res.status(400).json({ error: "too_many_links" });
      links.push({ provider: provider.id, url, linked_at: new Date().toISOString() });
      await userdb.setData(user.id, "linked_accounts", JSON.stringify(links));
      return res.status(200).json(await state(user.id));
    }

    if (action === "unlink") {
      const links = (await readLinks(user.id)).filter(l => l.provider !== String(body.provider || ""));
      await userdb.setData(user.id, "linked_accounts", JSON.stringify(links));
      return res.status(200).json(await state(user.id));
    }

    if (action === "public_profile") {
      const username = String(body.username || "").replace(/^@/, "");
      if (!USERNAME_RE.test(username)) return res.status(400).json({ error: "not_found" });
      const [target] = await userdb.rest(`tg_users?username=ilike.${encodeURIComponent(username.replace(/[\\%_*]/g, "\\$&"))}&select=tg_id,username&limit=1`);
      if (!target) return res.status(404).json({ error: "not_found" });
      if (target.tg_id !== Number(user.id) && !(await readPublic(target.tg_id))) return res.status(403).json({ error: "profile_private" });
      return res.status(200).json({ ok: true, username: target.username, links: withLabels(await readLinks(target.tg_id)) });
    }

    return res.status(400).json({ error: "unknown_action" });
  } catch (e) {
    console.error("profile", e.message);
    return res.status(500).json({ error: "profile_failed" });
  }
};
