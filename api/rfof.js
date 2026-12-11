// RFOF-Kabel-Box Endpoint:
//   GET  /api/rfof            -> Dosen-Liste + Verbindungsstatus
//   POST /api/rfof            -> { action: "call", socket, params, body, session }
// CORS wie profile.js; Rate-Limit 30/min/IP; ohne RFOF_NODE_URL bleibt die
// Box "unplugged" und TGRAM laeuft vollstaendig serverless weiter.
"use strict";

const box = require("./_rfof");

const ALLOWED_ORIGINS = ["https://rfof-network.github.io", "https://tgram-tau.vercel.app"];

function cors(res, origin) {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Max-Age", "600");
}

module.exports = async (req, res) => {
  cors(res, req.headers.origin || "");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "local";

  if (req.method === "GET") {
    const sess = req.query.session ? String(req.query.session).slice(0, 200) : "";
    const me = box.isPlugged() && sess
      ? await box.plug("accountMe", { session: sess }).catch(() => ({ status: 502, data: { error: "node_unreachable" } }))
      : null;
    res.status(200).json({
      box: "TGRAM RFOF Kabel-Box",
      abi: "v1.1.0",
      plugged: box.isPlugged(),
      sockets: box.publicSockets(),
      session: me && me.status === 200 ? { user: (me.data && me.data.account) || null } : null,
    });
    return;
  }

  if (req.method === "POST") {
    if (!box.allow(ip)) {
      res.status(429).json({ error: "rate_limited" });
      return;
    }
    let payload;
    try {
      payload = typeof req.body === "object" && req.body !== null ? req.body : JSON.parse(req.body || "{}");
    } catch {
      res.status(400).json({ error: "invalid_json" });
      return;
    }
    if (payload.action !== "call") {
      res.status(400).json({ error: "unsupported_action" });
      return;
    }
    const result = await box.plug(String(payload.socket || ""), {
      params: payload.params || {},
      body: payload.body,
      session: String(payload.session || "").slice(0, 200),
    });
    res.status(result.status).json(result.data);
    return;
  }

  res.status(405).json({ error: "method_not_allowed" });
};
