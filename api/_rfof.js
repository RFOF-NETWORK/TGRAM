// RFOF-Kabel-Box: TGRAM ist die Box mit den Steckdosen, rfof-mining-blockchain
// ist das Kabel. Jede Dose ist ein Endpunkt der RFOF-Node-API (ABI v1.1.0).
// Eigenschaften: Timeout, Body-Cap, Session-Passthrough (nur auth-Dosen),
// Rate-Limit 30 Calls/min/IP. Faellt die Node aus, bleibt TGRAM voll
// funktionsfaehig (Serverless parallel, wie gehabt).
"use strict";

const SOCKETS = Object.freeze([
  { id: "register", label: "Account registrieren", group: "Account", method: "POST", path: "/api/account/register", auth: false },
  { id: "login", label: "Account-Login", group: "Account", method: "POST", path: "/api/account/login", auth: false },
  { id: "accountMe", label: "Session-Profil", group: "Account", method: "GET", path: "/api/account/me", auth: true },
  { id: "accountLogout", label: "Session beenden", group: "Account", method: "POST", path: "/api/account/logout", auth: true },
  { id: "oauth", label: "OAuth-Callback (GitHub/Telegram)", group: "Account", method: "POST", path: "/api/account/oauth", auth: false },
  { id: "chaininfo", label: "Chain-Infos", group: "Chain", method: "GET", path: "/api/chaininfo", auth: false },
  { id: "blocks", label: "Blockliste", group: "Chain", method: "GET", path: "/api/blocks", auth: false },
  { id: "balance", label: "Kontostand", group: "Chain", method: "GET", path: "/api/balance/{id}", auth: false },
  { id: "mine", label: "Block minen (PoWS)", group: "Mining", method: "POST", path: "/api/mine", auth: false },
  { id: "stake", label: "Stake setzen", group: "Mining", method: "POST", path: "/api/stake", auth: false },
  { id: "storageStore", label: "Cell speichern", group: "Storage", method: "POST", path: "/api/storage/store", auth: false },
  { id: "storageRent", label: "Cell-Miete verlaengern", group: "Storage", method: "POST", path: "/api/storage/rent", auth: false },
  { id: "storageProve", label: "Verfuegbarkeitsbeweis (PoST)", group: "Storage", method: "POST", path: "/api/storage/prove", auth: false },
  { id: "storageList", label: "Gespeicherte Cells", group: "Storage", method: "GET", path: "/api/storage/list", auth: false },
  { id: "transfer", label: "RFOF-Transfer (OpTransfer)", group: "Token", method: "POST", path: "/api/transfer", auth: true },
  { id: "history", label: "Transfer-Historie", group: "Token", method: "GET", path: "/api/history/{id}", auth: false },
]);

const socketById = new Map(SOCKETS.map(s => [s.id, s]));

function nodeBase() {
  const url = (process.env.RFOF_NODE_URL || "").trim();
  if (!url) return "";
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

function timeoutMs() {
  const n = Number(process.env.RFOF_NODE_TIMEOUT_MS || 8000);
  return Number.isFinite(n) && n > 0 && n <= 30000 ? n : 8000;
}

function isPlugged() {
  return nodeBase() !== "";
}

function publicSockets() {
  return SOCKETS.map(({ id, label, group, method, path, auth }) => ({ id, label, group, method, path, auth }));
}

// Rate-Limit: 30 Calls/min/IP (In-Memory, serverless-tolerant).
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60 * 1000;
const hits = new Map();

function allow(ip) {
  const now = Date.now();
  const entry = hits.get(ip) || [];
  const fresh = entry.filter(t => now - t < RATE_WINDOW_MS);
  if (fresh.length >= RATE_LIMIT) {
    hits.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  hits.set(ip, fresh);
  if (hits.size > 1000) hits.clear();
  return true;
}

const MAX_BODY_BYTES = 32 * 1024;

async function plug(socketId, { params = {}, body = null, session = "" } = {}) {
  const socket = socketById.get(socketId);
  if (!socket) return { status: 404, data: { error: "socket_unknown" } };
  const base = nodeBase();
  if (!base) return { status: 503, data: { error: "box_unplugged" } };

  let path = socket.path.replace(/\{(\w+)\}/g, (_, key) => {
    const value = params[key];
    if (value === undefined || value === null || String(value) === "") {
      throw Object.assign(new Error("missing path param: " + key), { code: "param_missing" });
    }
    return encodeURIComponent(String(value));
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const headers = { accept: "application/json" };
    let payload;
    if (socket.method === "GET") {
      const qs = new URLSearchParams(
        Object.entries(params).filter(([k, v]) => v !== undefined && v !== null && v !== "" && !socket.path.includes("{" + k + "}"))
      ).toString();
      if (qs) path += (path.includes("?") ? "&" : "?") + qs;
    } else {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body == null ? {} : body);
      if (payload.length > MAX_BODY_BYTES) {
        return { status: 413, data: { error: "body_too_large" } };
      }
    }
    if (socket.auth && session) headers["x-rfof-session"] = String(session).slice(0, 200);

    const res = await fetch(base + path, {
      method: socket.method,
      headers,
      body: payload,
      signal: controller.signal,
    });
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 2000) }; }
    return { status: res.status, data };
  } catch (err) {
    if (err && err.code === "param_missing") return { status: 400, data: { error: "param_missing" } };
    if (err && err.name === "AbortError") return { status: 504, data: { error: "timeout" } };
    return { status: 502, data: { error: "node_unreachable" } };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { SOCKETS, publicSockets, socketById, nodeBase, timeoutMs, isPlugged, allow, plug };
