const test = require("node:test");
const assert = require("node:assert/strict");

// The own AXF jetton minter is published as public config (contract addresses are public);
// before the owner deploys it, the field is an empty string and the frontend waits for deploy.
test("public config publishes the owner AXF minter from the environment", () => {
  const envKeys = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "AXF_MINTER"];
  const original = envKeys.map((k) => process.env[k]);
  const handler = require("../api/_publicconfig");
  const call = () => {
    const res = {
      headers: {},
      setHeader(k, v) { this.headers[k] = v; return this; },
      status(c) { this.code = c; return this; },
      json(body) { this.body = body; return this; },
      end() { return this; },
    };
    handler({ method: "GET", headers: {} }, res);
    return res;
  };
  try {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_PUBLISHABLE_KEY = "anon-test-key";
    delete process.env.AXF_MINTER;
    let r = call();
    assert.equal(r.code, 200);
    assert.equal(r.body.axfMinter, "");

    process.env.AXF_MINTER = "EQTest-own-minter-address-0000000000000000000000000";
    r = call();
    assert.equal(r.code, 200);
    assert.equal(r.body.axfMinter, "EQTest-own-minter-address-0000000000000000000000000");
    assert.equal(r.body.supabaseUrl, "https://example.supabase.co");
  } finally {
    envKeys.forEach((k, i) => {
      if (original[i] === undefined) delete process.env[k];
      else process.env[k] = original[i];
    });
  }
});
