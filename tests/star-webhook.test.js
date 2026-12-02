const test = require("node:test");
const assert = require("node:assert/strict");

test("webhook authentication and database failures prevent acknowledging Stars payments", async () => {
  const storePath = require.resolve("../api/_star_store");
  const economyPath = require.resolve("../api/_economy");
  const telegramPath = require.resolve("../api/telegram");
  const originalEnv = { ...process.env };
  require.cache[storePath] = {
    id: storePath, filename: storePath, loaded: true,
    exports: {
      paymentEvent: () => ({ id: "c1" }),
      saveEvent: async () => { throw new Error("database unavailable"); },
      refundEvent: () => ({}),
    },
  };
  require.cache[economyPath] = {
    id: economyPath, filename: economyPath, loaded: true,
    exports: { PRICING: { cost: {} }, withRequest: (_req, callback) => callback() },
  };
  const response = () => ({ statusCode: 0, status(code) { this.statusCode = code; return this; }, json() { return this; }, end() { return this; } });
  const req = { method: "POST", headers: {}, body: { message: { chat: { id: 1 }, from: { id: 1 }, successful_payment: {} } } };
  try {
    process.env.DATABASE_URL = "postgres://test";
    process.env.TELEGRAM_BOT_TOKEN = "test";
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    let handler = require("../api/telegram");
    let res = response();
    await handler(req, res);
    assert.equal(res.statusCode, 401);
    delete require.cache[telegramPath];

    process.env.TELEGRAM_WEBHOOK_SECRET = "secret";
    handler = require("../api/telegram");
    res = response();
    await handler(req, res);
    assert.equal(res.statusCode, 401);
    req.headers["x-telegram-bot-api-secret-token"] = "secret";
    res = response();
    const originalError = console.error;
    console.error = () => {};
    try { await handler(req, res); } finally { console.error = originalError; }
    assert.equal(res.statusCode, 500);
  } finally {
    delete require.cache[storePath];
    delete require.cache[economyPath];
    delete require.cache[telegramPath];
    for (const key of ["DATABASE_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  }
});
