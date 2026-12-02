const test = require("node:test");
const assert = require("node:assert/strict");
const { paymentEvent, historyEvent, refundEvent, saveEvent } = require("../api/_star_store");
const { syncHistory } = require("../scripts/sync-star-history");

test("validates invoice ownership and distinguishes refunds", () => {
  const payment = { currency: "XTR", invoice_payload: "TGRAM:42", telegram_payment_charge_id: "charge", total_amount: 5 };
  assert.deepEqual(paymentEvent(payment, 42), { id: "charge", type: "payment", userId: "42", amount: 5 });
  assert.throws(() => paymentEvent(payment, 43), /Ungueltige/);
  assert.throws(() => paymentEvent({ ...payment, total_amount: -1 }, 42), /Ungueltige/);
  assert.deepEqual(historyEvent({ id: "charge", amount: 5, receiver: { type: "user", transaction_type: "invoice_payment" } }), refundEvent("charge", 5));
  assert.equal(historyEvent({ id: "other", amount: 5, source: { type: "user", user: { id: 42 }, invoice_payload: "other" } }), null);
});

test("reconciliation scans every page and does not silently accept errors", async () => {
  const writes = [];
  const db = { query: async (sql, params) => { writes.push(params); return { rowCount: 1 }; } };
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    const transactions = urls.length === 1
      ? Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, amount: 1, source: { type: "user", user: { id: 42 }, invoice_payload: "TGRAM:42" } }))
      : [{ id: "c0", amount: 1, receiver: { type: "user", transaction_type: "invoice_payment" } }];
    return { ok: true, json: async () => ({ ok: true, result: { transactions } }) };
  };
  assert.equal(await syncHistory("token", db, request), 101);
  assert.match(urls[1], /offset=100/);
  assert.deepEqual(writes.at(-1), ["c0", "refund", null, 1]);
  await assert.rejects(syncHistory("token", db, async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) })), /Telegram-Historie/);
  await assert.rejects(saveEvent(refundEvent("c0", 1), { query: async () => ({ rowCount: 0 }) }), /Widerspruechliche/);
});
