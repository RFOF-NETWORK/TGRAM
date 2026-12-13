// Read-only settings for the logged-in Telegram profile.
// Public identifiers (IDs, SSH public keys, fingerprints, domains, manifests) are returned
// so the app can reveal them behind an eye toggle. Secrets (tokens, passwords, mnemonics,
// service-role keys) never leave the server: only whether they are set is reported.
const userdb = require("./_userdb");
const github = require("./_github");
const { verifyInitData } = require("./extension");
const publicConfig = require("./_publicconfig");

const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
const OWNER_ORG = "RFOF-NETWORK";
const MAX_VALUE = 400;

const PUBLIC_GROUPS = [
  ["GitHub", [/^GH_(USER|REPO|CLIENT)_ID(_\d+)*$/, /^GITHUB_APP_CLIENT_ID$/, /^GITHUB_SSH_KEY_FINGERPRINT$/]],
  ["SSH (öffentlich)", [/^(ED|ECDSA|RSA)_(PUB|SHA)(_\d+)*$/]],
  ["TGRAM Besitzer", [/^TGRAM_OWNER_(DOMAIN|RAW_PREFIX)(_\d+)*$/, /^TGRAM_SUPPORTED_TOKENS$/]],
  ["TON", [/^TON_MULTISIG_VAULT$/, /^TONCONNECT_MANIFEST_URL\d*(_\d+)*$/, /^TONCENTER_RPC_URL(_\d+)*$/]],
  ["RFOF Netzwerk", [/^RFOF_EBENE\d_(GITHUB_URL|MAIN_DOMAIN|SUBDOMAINS)$/, /^RFOF_NODE_(URL|TIMEOUT_MS)$/]],
  ["Supabase (öffentlich)", [/^SUPABASE_URL$/, /^SUPABASE_PROJECT_REF$/, /^SUPABASE_PUBLISHABLE_KEY$/]],
  ["KI", [/^GEMINI_ACTIVE_MODEL(_\d+)*$/]],
];

const SECRET_KEYS = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "BOT_WALLET_MNEMONIC",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_JWT_SECRET",
  "POSTGRES_PASSWORD",
  "POSTGRES_URL",
  "PRIVATE_BACKEND_ADMIN_URL",
  "AI_STUDIO_PRIVATE_API_URL",
  "key",
  "key_2",
];

const CAPABILITIES = [
  ["copilot", "TGRAM Copilot / KI-Befehle"],
  ["trading", "DEX-Trading und Paper-Trading"],
  ["launchpad", "TLPFG Launchpad (Coin-Launch)"],
  ["staking", "Staking und Mining"],
  ["mts", "MTS-Rechner und Transfers"],
  ["github", "Eigenes GitHub im Profil"],
  ["guardian", "Guardian-Sitzung (hält die Sitzung bis zum Logout)"],
  ["minting", "AXF-Minting"],
];
const ADMIN_ONLY = new Set(["minting"]);

const looksMasked = v => /^\*+$/.test(v) || /\*{4,}/.test(v);
const stripQuery = v => (/^https?:\/\//i.test(v) ? v.split("?")[0] : v);

function publicIdentifiers() {
  const names = Object.keys(process.env).sort();
  return PUBLIC_GROUPS.map(([group, patterns]) => ({
    group,
    items: names
      .filter(n => patterns.some(p => p.test(n)))
      .map(name => {
        const raw = String(process.env[name] || "").trim();
        if (!raw) return { name, status: "empty" };
        if (looksMasked(raw)) return { name, status: "masked_placeholder" };
        return { name, status: "set", value: stripQuery(raw).slice(0, MAX_VALUE) };
      }),
  })).filter(g => g.items.length);
}

const secretStatus = () => SECRET_KEYS.map(name => ({ name, set: Boolean(String(process.env[name] || "").trim()) }));

async function githubStatus(uid) {
  const conn = await github.load(uid);
  return {
    deviceLogin: Boolean(github.CLIENT_ID),
    connected: github.usable(conn),
    login: github.usable(conn) ? conn.login : null,
    repo: github.usable(conn) ? conn.repo : null,
  };
}

module.exports = async (req, res) => {
  // Hobby plan allows 12 functions per deployment; /api/public-config is rewritten here (vercel.json).
  if (req.query && req.query.__route === "public-config") return publicConfig(req, res);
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
    const admin = await userdb.isAdmin(user.id);
    const action = body.action || "overview";

    if (action === "overview") {
      return res.status(200).json({
        ok: true,
        profile: { id: user.id, username: user.username || null, role: admin ? "admin" : "user" },
        capabilities: CAPABILITIES.map(([id, label]) => ({ id, label, enabled: admin || !ADMIN_ONLY.has(id) })),
        identifiers: publicIdentifiers(),
        secrets: secretStatus(),
        github: await githubStatus(user.id),
      });
    }

    if (action === "github_connect") {
      const start = await github.startDevice(user.id);
      if (!start) return res.status(409).json({ error: "github_client_id_missing" });
      return res.status(200).json({ ok: true, ...start });
    }

    if (action === "github_finish") {
      const r = await github.finishDevice(user.id);
      return res.status(200).json({ ...r, github: await githubStatus(user.id) });
    }

    if (action === "github_logout") {
      await github.logout(user.id);
      return res.status(200).json({ ok: true, github: await githubStatus(user.id) });
    }

    if (action === "github_repos") {
      if (body.scope === "global") {
        return res.status(200).json({ ok: true, scope: "global", org: OWNER_ORG, repos: await github.publicOrgRepos(OWNER_ORG) });
      }
      const conn = await github.load(user.id);
      if (!github.usable(conn)) return res.status(200).json({ ok: true, scope: "local", connected: false, repos: [] });
      return res.status(200).json({ ok: true, scope: "local", connected: true, login: conn.login, repos: await github.myRepos(conn) });
    }

    return res.status(400).json({ error: "unknown_action" });
  } catch (e) {
    console.error("settings", e.message);
    return res.status(500).json({ error: "settings_failed", detail: String(e.message || e).slice(0, 160) });
  }
};
