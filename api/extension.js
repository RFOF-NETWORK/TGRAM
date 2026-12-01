// KI-Extension API: every Telegram user can create their own extension of the TGRAM AI
// (name + persona). The user is identified only through Telegram's signed initData,
// so nobody can read or overwrite another user's extension.
const crypto = require("crypto");
const userdb = require("./_userdb");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];
const MAX_AGE_S = 24 * 3600;
const EXT_KEY = "ai_extension";

// Browser session outside Telegram: issued only after the Telegram user confirmed the login in the bot
// (api/telegram.js -> web login), so it carries the same identity as signed initData.
const WEB_PREFIX = "tgw1.";
const WEB_TTL_MS = 30 * 24 * 3600 * 1000;
const webMac = body => crypto.createHmac("sha256", crypto.createHmac("sha256", "tgram-web-session").update(TOKEN).digest()).update(body).digest("base64url");

function issueWebSession(user) {
  if (!TOKEN) throw new Error("server_not_configured");
  const u = { id: Number(user.id), first_name: String(user.first_name || "").slice(0, 64), username: String(user.username || "").slice(0, 32) };
  const body = Buffer.from(JSON.stringify({ u, e: Date.now() + WEB_TTL_MS })).toString("base64url");
  return { token: WEB_PREFIX + body + "." + webMac(body), user: u, exp: Date.now() + WEB_TTL_MS };
}

function readWebSession(token) {
  const [body, mac] = token.slice(WEB_PREFIX.length).split(".");
  if (!body || !mac || body.length > 600) return null;
  const expected = webMac(body);
  if (expected.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString());
    return Date.now() < Number(s.e) && Number.isSafeInteger(s.u?.id) ? s.u : null;
  } catch {
    return null;
  }
}

function verifyInitData(initData) {
  if (!TOKEN || !initData) return null;
  if (initData.startsWith(WEB_PREFIX)) return readWebSession(initData);
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const expected = crypto.createHmac("sha256", secret).update(check).digest("hex");
  if (expected.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(params.get("auth_date") || 0) > MAX_AGE_S) return null;
  try {
    return JSON.parse(params.get("user") || "null");
  } catch {
    return null;
  }
}

function parseExtension(row) {
  if (!row) return null;
  try {
    return { ...JSON.parse(row.value.text), updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

async function getExtension(uid) {
  return parseExtension(await userdb.getData(uid, EXT_KEY));
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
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
    if (body.action === "get") return res.status(200).json({ ok: true, extension: await getExtension(user.id) });
    if (body.action === "save") {
      const name = String(body.name || "").trim().slice(0, 40);
      const persona = String(body.persona || "").trim().slice(0, 1200);
      if (name.length < 2 || persona.length < 10) return res.status(400).json({ error: "name_and_persona_required" });
      await userdb.setData(user.id, EXT_KEY, JSON.stringify({ name, persona, base: "TGRAM Copilot" }));
      await userdb.logEvent(user.id, "extension_saved", { meta: { name } });
      return res.status(200).json({ ok: true, extension: await getExtension(user.id) });
    }
    return res.status(400).json({ error: "unknown_action" });
  } catch (e) {
    console.error("extension", e.message);
    return res.status(500).json({ error: "storage_failed" });
  }
};

module.exports.getExtension = getExtension;
module.exports.verifyInitData = verifyInitData;
module.exports.issueWebSession = issueWebSession;
