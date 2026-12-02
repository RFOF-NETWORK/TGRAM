// Durable record of XTR invoice payments and refunds. This is separate from
// credit spending until identity verification and historical reconciliation exist.
const { Pool } = require("pg");

let pool;
function database() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL fehlt");
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  return pool;
}

function paymentEvent(payment, userId) {
  const subject = String(userId || "");
  if (payment.currency !== "XTR" || !/^\d+$/.test(subject) ||
      ![`TGRAM:${subject}`, `AXF:${subject}`].includes(payment.invoice_payload) ||
      !payment.telegram_payment_charge_id ||
      !Number.isSafeInteger(payment.total_amount) || payment.total_amount <= 0) {
    throw new Error("Ungueltige XTR-Zahlung");
  }
  return { id: payment.telegram_payment_charge_id, type: "payment", userId: subject, amount: payment.total_amount };
}

function historyEvent(transaction) {
  const partner = transaction.source;
  if (partner?.type === "user" && [`TGRAM:${partner.user?.id}`, `AXF:${partner.user?.id}`].includes(partner.invoice_payload)) {
    return paymentEvent({
      currency: "XTR",
      invoice_payload: partner.invoice_payload,
      telegram_payment_charge_id: transaction.id,
      total_amount: transaction.amount,
    }, partner.user?.id);
  }
  if (transaction.receiver?.type === "user" && transaction.receiver.transaction_type === "invoice_payment") {
    return refundEvent(transaction.id, transaction.amount);
  }
  return null;
}

function refundEvent(id, amount) {
  if (!id || !Number.isSafeInteger(amount) || amount <= 0) throw new Error("Ungueltige XTR-Erstattung");
  return { id, type: "refund", userId: null, amount };
}

async function saveEvent(event, db = database()) {
  const result = await db.query(
    `INSERT INTO tgram_star_events (charge_id, event_type, telegram_user_id, amount)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (charge_id, event_type) DO UPDATE SET charge_id = EXCLUDED.charge_id
     WHERE tgram_star_events.telegram_user_id IS NOT DISTINCT FROM EXCLUDED.telegram_user_id
       AND tgram_star_events.amount = EXCLUDED.amount
     RETURNING charge_id`,
    [event.id, event.type, event.userId, event.amount],
  );
  if (result.rowCount !== 1) throw new Error("Widerspruechliche XTR-Buchung");
}

async function close() {
  if (pool) { await pool.end(); pool = undefined; }
}

module.exports = { database, paymentEvent, historyEvent, refundEvent, saveEvent, close };
