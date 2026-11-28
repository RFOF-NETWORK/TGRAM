// Linked accounts on external portals plus public/private profile visibility.
// Links are stored per Telegram user; other users can read them only while the profile is public.
const userdb = require("./_userdb");
const { verifyInitData } = require("./extension");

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

const readLinks = async uid => (await readJson(uid, "linked_accounts", [])).filter(l => providerById.has(l.provider));
const readPublic = async uid => (await readJson(uid, "profile_public", false)) === true;
const withLabels = links => links.map(l => ({ ...l, label: providerById.get(l.provider).label }));

async function state(uid) {
  return { ok: true, public: await readPublic(uid), links: withLabels(await readLinks(uid)), providers: publicProviders };
}

module.exports = async (req, res) => {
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
  const user = verifyInitData(String(body.initData || ""));
  if (!user?.id) return res.status(401).json({ error: "telegram_login_required" });

  try {
    await userdb.touchUser(user);
    const action = body.action || "links";

    if (action === "links") return res.status(200).json(await state(user.id));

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
      const [target] = await userdb.rest(`tg_users?username=ilike.${encodeURIComponent(username)}&select=tg_id,username&limit=1`);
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
