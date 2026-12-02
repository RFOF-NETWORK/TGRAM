// Initialize the ledger and reconcile the complete Telegram transaction history.
const { database, historyEvent, saveEvent, close } = require("../api/_star_store");

async function initialize(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS tgram_star_events (
    charge_id TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('payment', 'refund')),
    telegram_user_id TEXT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (charge_id, event_type),
    CHECK ((event_type = 'payment' AND telegram_user_id IS NOT NULL) OR
           (event_type = 'refund' AND telegram_user_id IS NULL))
  )`);
}

async function syncHistory(token, db, request = fetch) {
  let count = 0;
  for (let offset = 0; ; offset += 100) {
    const response = await request(`https://api.telegram.org/bot${token}/getStarTransactions?offset=${offset}&limit=100`, {
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json();
    if (!response.ok || !body.ok || !Array.isArray(body.result?.transactions)) {
      throw new Error(`Telegram-Historie nicht abrufbar: ${body.description || response.status}`);
    }
    for (const transaction of body.result.transactions) {
      const event = historyEvent(transaction);
      if (event) { await saveEvent(event, db); count++; }
    }
    if (body.result.transactions.length < 100) break;
  }
  return count;
}

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.DATABASE_URL) throw new Error("TELEGRAM_BOT_TOKEN und DATABASE_URL sind erforderlich");
  const db = database();
  await initialize(db);
  const count = await syncHistory(token, db);
  console.log(`${count} relevante Buchungen abgeglichen.`);
}

if (require.main === module) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(close);
}

module.exports = { initialize, syncHistory };
