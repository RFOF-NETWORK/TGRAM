const URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const ADMIN_TG_ID = String(process.env.TGRAM_ADMIN_TG_ID || "").trim();
const KEY_RE = /^[a-z0-9_-]{1,64}$/;
// Keys owned by the profile/OAuth/wallet flows; user commands must never write them directly.
const RESERVED_KEY_RE = /^(?:linked_accounts|profile_public|identities|oauth_.*|wallet_.*|tonproof_.*|weblogin_.*)$/;
const isReservedKey = key => RESERVED_KEY_RE.test(String(key || ""));

async function rest(path, { method = "GET", body, prefer } = {}) {
  if (!URL || !KEY) throw new Error("Supabase not configured");
  const r = await fetch(`${URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: KEY,
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
      ...(prefer ? { prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    console.error("supabase", r.status, (await r.text()).slice(0, 500));
    throw new Error(`supabase ${r.status}`);
  }
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const idOf = uid => {
  const n = Number(uid);
  if (!Number.isSafeInteger(n)) throw new Error("invalid tg id");
  return n;
};

async function touchUser(from) {
  const tg_id = idOf(from.id);
  const [user] = await rest("tg_users?on_conflict=tg_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { tg_id, username: from.username || null, first_name: from.first_name || null, last_seen: new Date().toISOString() },
  });
  // Usernames can be changed and reclaimed, so only the configured numeric Telegram ID may be promoted.
  if (user.role !== "admin" && ADMIN_TG_ID && String(tg_id) === ADMIN_TG_ID) {
    const existing = await rest("tg_users?role=eq.admin&select=tg_id");
    if (!existing.length) {
      const [promoted] = await rest(`tg_users?tg_id=eq.${tg_id}`, { method: "PATCH", prefer: "return=representation", body: { role: "admin" } });
      return promoted;
    }
  }
  return user;
}

// AI points are an AXF-backed claim on Stars. They only turn into stars_earned
// once real AXF has bought real Stars (settleStars), never on interaction alone.
async function logEvent(uid, kind, { chars = 0, points = 0, meta = {} } = {}) {
  const id = idOf(uid);
  await rest("tg_events", { method: "POST", body: { tg_id: id, kind, chars, stars: 0, meta: { ...meta, points } } });
  if (points) await rpc("tg_add_points", { p_tg_id: id, p_points: points });
}

const rpc = (fn, args) => rest(`rpc/${fn}`, { method: "POST", body: args });

async function settleStars(uid, stars, axfSpent) {
  const id = idOf(uid);
  const n = Number(stars);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error("invalid stars");
  if (!(await rpc("tg_settle_stars", { p_tg_id: id, p_stars: n }))) throw new Error("not enough AI points");
  await rest("tg_events", { method: "POST", body: { tg_id: id, kind: "settle", stars: n, meta: { axf_spent: axfSpent } } });
}

// Fixed-window limiter shared across serverless instances. Fails closed when the DB is unreachable.
async function rateHit(subject, bucket, limit, windowSeconds) {
  try {
    return (await rpc("tg_rate_hit", { p_subject: String(subject), p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds })) === true;
  } catch (e) {
    console.error("rateHit", e.message);
    return false;
  }
}

// Exclusive cross-instance lease; only taken when free or expired. Fails closed.
async function takeLease(name, holder, seconds) {
  try {
    return (await rpc("tg_take_lease", { p_name: name, p_holder: holder, p_seconds: seconds })) === true;
  } catch (e) {
    console.error("takeLease", e.message);
    return false;
  }
}

async function releaseLease(name, holder) {
  await rpc("tg_release_lease", { p_name: name, p_holder: holder }).catch((e) => console.error("releaseLease", e.message));
}

async function chargeCredits(subject, cost, available) {
  return (await rpc("tg_charge_credits", { p_subject: String(subject), p_cost: cost, p_available: available })) === true;
}

async function setData(uid, key, text) {
  if (!KEY_RE.test(key)) throw new Error("bad key");
  await rest("tg_user_data?on_conflict=tg_id,key", {
    method: "POST",
    prefer: "resolution=merge-duplicates",
    body: { tg_id: idOf(uid), key, value: { text: String(text).slice(0, 4000) }, updated_at: new Date().toISOString() },
  });
}

async function getData(uid, key) {
  if (!KEY_RE.test(key)) return null;
  const [row] = await rest(`tg_user_data?tg_id=eq.${idOf(uid)}&key=eq.${encodeURIComponent(key)}&select=value,updated_at`);
  return row || null;
}

async function myOverview(uid) {
  const id = idOf(uid);
  const [[user], keys, events] = await Promise.all([
    rest(`tg_users?tg_id=eq.${id}&select=role,stars_earned,axf_minted,ai_points,created_at`),
    rest(`tg_user_data?tg_id=eq.${id}&select=key&order=key`),
    rest(`tg_events?tg_id=eq.${id}&select=chars`),
  ]);
  return {
    role: user?.role || "user",
    stars: user?.stars_earned || 0,
    axf: Number(user?.axf_minted || 0),
    points: Number(user?.ai_points || 0),
    since: user?.created_at,
    keys: keys.map(k => k.key).filter(k => !k.startsWith("_")),
    messages: events.length,
    chars: events.reduce((s, e) => s + e.chars, 0),
  };
}

async function deleteMe(uid) {
  await rest(`tg_users?tg_id=eq.${idOf(uid)}`, { method: "DELETE" });
}

async function isAdmin(uid) {
  const [u] = await rest(`tg_users?tg_id=eq.${idOf(uid)}&select=role`);
  return u?.role === "admin";
}

async function adminStats() {
  const [users, events] = await Promise.all([
    rest("tg_users?select=tg_id,stars_earned,axf_minted,ai_points,last_seen"),
    rest("tg_events?select=chars,kind,meta"),
  ]);
  const dayAgo = Date.now() - 864e5;
  return {
    cells: events.reduce((s, e) => s + Number(e.meta?.cells || 0), 0),
    aiReplies: events.filter(e => e.kind === "ai").length,
    users: users.length,
    active24h: users.filter(u => Date.parse(u.last_seen) > dayAgo).length,
    stars: users.reduce((s, u) => s + u.stars_earned, 0),
    axf: users.reduce((s, u) => s + Number(u.axf_minted), 0),
    points: users.reduce((s, u) => s + Number(u.ai_points), 0),
    messages: events.filter(e => e.kind === "msg" || e.kind === "cmd").length,
    chars: events.reduce((s, e) => s + e.chars, 0),
  };
}

async function adminId() {
  const [u] = await rest("tg_users?role=eq.admin&select=tg_id&order=created_at&limit=1");
  return u?.tg_id || null;
}

async function saveAutopilotReport(report) {
  const id = await adminId();
  if (id) await setData(id, "autopilot_report", JSON.stringify(report));
}

const REFERRAL_POINTS = 10;

// Only brand-new users (no prior events) can be credited to a referrer, once.
async function setReferrer(uid, referrerId) {
  const id = idOf(uid);
  const ref = idOf(referrerId);
  if (id === ref) return false;
  const [referrer] = await rest(`tg_users?tg_id=eq.${ref}&select=tg_id`);
  if (!referrer) return false;
  const prior = await rest(`tg_events?tg_id=eq.${id}&select=id&limit=1`);
  if (prior.length) return false;
  const updated = await rest(`tg_users?tg_id=eq.${id}&referred_by=is.null`, {
    method: "PATCH",
    prefer: "return=representation",
    body: { referred_by: ref },
  });
  if (!updated.length) return false;
  await logEvent(id, "joined_via_ref", { meta: { referrer: ref } });
  await logEvent(ref, "referral", { points: REFERRAL_POINTS, meta: { referee: id } });
  return true;
}

module.exports = { rest, rateHit, takeLease, releaseLease, chargeCredits, setReferrer, REFERRAL_POINTS, touchUser, logEvent, settleStars, setData, getData, myOverview, deleteMe, isAdmin, adminStats, adminId, saveAutopilotReport, KEY_RE, isReservedKey };
