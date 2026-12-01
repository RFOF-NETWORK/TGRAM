// Bot commands for the web AI chat: same texts and links as @toncoing_bot in Telegram.
// Personal commands need a verified Telegram user (Mini App initData); public ones only a subject.
const { PRICING, balance, paymentLink, accountLinks } = require("./_economy");
const { extensionAddress } = require("./_botwallet");
const { AXF_PER_STAR, payloadFor, axfClaims } = require("./_axf");
const userdb = require("./_userdb");
const cells = require("./_cells");

const PERSONAL = new Set(["meinedaten", "speichern", "laden", "loeschen", "admin", "settings", "axf", "stars"]);
const COMMANDS = ["price", "kosten", "buy", "credits", ...PERSONAL];

async function invoiceLink(params) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/createInvoiceLink`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Telegram-Fehler");
  return j.result;
}

const explorerRow = (links) => (links ? [{ text: "Wallet auf Tonviewer", url: links.tonviewer }, { text: "Tonscan", url: links.tonscan }] : []);

async function runBotCommand(name, arg, { subject, user }) {
  const uid = user ? String(user.id) : null;
  if (PERSONAL.has(name) && !uid) {
    return { text: `/${name} braucht deinen Telegram-Account. Oeffne die Mini App ueber @toncoing_bot.` };
  }

  if (name === "price") {
    return {
      text:
        `KI: ${PRICING.cost.ai} Credits | Befehl: ${PRICING.cost.command} | Game: ${PRICING.cost.game}\n` +
        `DEX-Handelsgebuehr: ${PRICING.dexFeePercent} %\n1 TON = ${PRICING.creditsPerTon} Credits\n\n` +
        `KI-Punkte pro Nachricht (Beispiel 100 Zeichen):\n${cells.formatChain(cells.chain("x".repeat(100)))}`,
    };
  }
  if (name === "kosten") {
    if (!arg) return { text: "Nutzung: /kosten <text>" };
    return { text: cells.formatChain(cells.chain(arg)) };
  }
  if (name === "credits") {
    if (!uid) return { text: "/credits braucht deinen Telegram-Account. Oeffne die Mini App ueber @toncoing_bot." };
    const b = await balance(uid);
    return { text: `Credits: ${b.available} verfuegbar (bezahlt ${b.paid}, verbraucht ${b.used}).` };
  }
  if (name === "buy") {
    const who = uid || subject;
    const link = await paymentLink(who);
    if (!link) return { text: "Die Extension-Wallet ist gerade nicht eingerichtet. Zahlungen sind voruebergehend pausiert." };
    const ext = await extensionAddress();
    return {
      text: `Sende TON oder NEC/BBC/AXF an die Extension-Wallet:\n${ext}\nKommentar: TGRAM:${who}`,
      links: [{ text: "Jetzt zahlen", url: link }, ...explorerRow(accountLinks(ext))],
    };
  }

  if (name === "stars") {
    const amount = Math.min(10000, Math.max(1, parseInt(arg, 10) || 50));
    const url = await invoiceLink({
      title: "TGRAM Credits",
      description: `${amount} Credits fuer TGRAM (1 Star = 1 Credit). Unterstuetzt die Bereitstellung der KI.`,
      payload: `TGRAM:${uid}`,
      currency: "XTR",
      prices: [{ label: `${amount} Credits`, amount }],
    });
    return { text: `${amount} Credits mit Telegram Stars kaufen.`, invoice: url };
  }
  if (name === "axf") {
    const stars = parseInt(arg, 10);
    if (stars > 0) {
      const n = Math.min(10000, stars);
      const url = await invoiceLink({
        title: "AXF mit Stars kaufen",
        description: `${n * AXF_PER_STAR} AXF fuer ${n} Stars (1 Star = ${AXF_PER_STAR} AXF).`,
        payload: payloadFor(uid),
        currency: "XTR",
        prices: [{ label: `${n * AXF_PER_STAR} AXF`, amount: n }],
      });
      return { text: `${n * AXF_PER_STAR} AXF fuer ${n} Stars kaufen.`, invoice: url };
    }
    const c = await axfClaims(uid);
    return {
      text:
        `Dein AXF: ${c.axf} (aus ${c.stars} Stars, ${c.payments} Kaeufe) · ` +
        (c.onchain ? `on-chain ueber Minter ${c.minter}` : "reserviert, Lieferung nach AXF-Deploy") +
        `\nKaufen: /axf <Stars>, z. B. /axf 50 (1 Star = ${AXF_PER_STAR} AXF).`,
    };
  }

  await userdb.touchUser(user).catch(() => null);
  if (name === "meinedaten") {
    const o = await userdb.myOverview(uid);
    return {
      text: [
        `Deine Datenbank (${o.role === "admin" ? "Admin" : "Nutzer"})`,
        `KI-Punkte: ${o.points} (AXF-gedeckt, werden erst zu Stars, wenn AXF echte Stars gekauft hat)`,
        `Echte Stars ausgezahlt: ${o.stars} | AXF: ${o.axf}`,
        `Nachrichten: ${o.messages} | Zeichen: ${o.chars}`,
        `Gespeicherte Eintraege: ${o.keys.length ? o.keys.join(", ") : "keine"}`,
        "/speichern <name> <text> | /laden <name> | /loeschen",
      ].join("\n"),
    };
  }
  if (name === "speichern") {
    const [key, ...val] = arg.split(" ");
    const k = (key || "").toLowerCase();
    if (!userdb.KEY_RE.test(k) || k.startsWith("_") || userdb.isReservedKey(k) || !val.join(" ").trim()) {
      return { text: "Nutzung: /speichern <name> <text> (name: a-z, 0-9, _ -, nicht mit _ beginnen)" };
    }
    await userdb.setData(uid, k, val.join(" ").trim());
    return { text: `Gespeichert in deiner Datenbank: ${k}` };
  }
  if (name === "laden") {
    const row = !arg || arg.startsWith("_") ? null : await userdb.getData(uid, arg.toLowerCase());
    return { text: row ? `${arg}:\n${row.value.text}` : "Kein Eintrag mit diesem Namen." };
  }
  if (name === "loeschen") {
    if (arg !== "ja") return { text: "Loescht alle deine Daten unwiderruflich. Bestaetigen mit: /loeschen ja" };
    await userdb.deleteMe(uid);
    return { text: "Deine Daten wurden geloescht." };
  }

  const admin = await userdb.isAdmin(uid).catch(() => false);
  if (!admin) return { text: "Nur fuer den Admin." };
  if (name === "admin") {
    const s = await userdb.adminStats();
    return {
      text: `Admin-Uebersicht\nNutzer: ${s.users} (aktiv 24h: ${s.active24h})\nNachrichten: ${s.messages} (KI-Antworten: ${s.aiReplies}) | Zeichen: ${s.chars} | Cells: ${s.cells}\nKI-Punkte offen: ${s.points} | Echte Stars ausgezahlt: ${s.stars} | AXF gesamt: ${s.axf}`,
    };
  }
  if (name === "settings") {
    const groups = {
      "KI (AI Gateway)": ["VERCEL_OIDC_TOKEN", "AI_GATEWAY_API_KEY", "GEMINI_API_BASE", "GEMINI_ACTIVE_MODEL"],
      Telegram: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"],
      "TON / Blockchain": ["BOT_WALLET_MNEMONIC", "TON_MULTISIG_VAULT", "TONCENTER_RPC_URL", "TONCONNECT_MANIFEST_URL", "TGRAM_SUPPORTED_TOKENS"],
      "Datenbank (Supabase)": ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "POSTGRES_URL"],
      GitHub: ["GITHUB_APP_CLIENT_ID", "GITHUB_TOKEN"],
      "Login (Google/Microsoft)": ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
    };
    const lines = Object.entries(groups).map(([g, keys]) => `${g}\n` + keys.map((k) => `  ${process.env[k] ? "OK " : "-- "} ${k}`).join("\n"));
    return { text: `Settings-Cluster (nur Status, keine Geheimwerte)\n\n${lines.join("\n\n")}` };
  }
  return { text: "Unbekannter Befehl. /help zeigt alle Befehle." };
}

module.exports = { COMMANDS, runBotCommand };
