const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync(require.resolve("../app/index.html"), "utf8");
const helperStart = html.indexOf("    function activeTonConnectSession()");
const guardedStart = html.indexOf("    // A failed or unreachable preflight", helperStart);
const txHelpersEnd = html.indexOf("    // TEP-74 jetton transfer", guardedStart);

function makeSession(walletName = "Tonkeeper") {
  const requests = [];
  const dialog = {
    open: false,
    returnValue: "",
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; this.open = false; this.onclose?.(); },
    querySelectorAll: () => [radio],
    querySelector: () => radio,
    addEventListener(_name, listener) { this.onclose = listener; },
  };
  const radio = { checked: true, value: "both", onchange: null };
  const yes = { hidden: true, onclick: null };
  const status = { textContent: "" };
  const list = { innerHTML: "" };
  const tc = {
    connected: true,
    account: { address: "active-wallet", chain: "-239" },
    wallet: { device: { appName: walletName } },
    async sendTransaction(request) { requests.push(request); return { boc: "signed" }; },
  };
  const context = vm.createContext({
    tc,
    userAddress: "active-wallet",
    network: "mainnet",
    API_BASE: "https://tgram.example/api",
    tgInitData: () => "",
    esc: String,
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: (id) => ({
      "preflight-dialog": dialog,
      "preflight-status": status,
      "preflight-checks": list,
      "preflight-yes": yes,
    })[id] },
    fetch: async () => ({ json: async () => ({
      ok: true,
      mode: "both",
      runs: { mainnet: { checks: [], feeTon: 0.0001 }, testnet: { checks: [], skipped: true } },
    }) }),
  });
  vm.runInContext(html.slice(helperStart, txHelpersEnd), context);
  return { context, tc, requests, yes, dialog };
}

async function approveTransaction(session, to, amount) {
  const pending = session.context.sendTon(to, amount);
  for (let i = 0; i < 10 && !session.yes.onclick; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof session.yes.onclick, "function");
  session.yes.onclick();
  await pending;
}

test("TON Connect wallets each receive a separate confirmation after preflight", async () => {
  const session = makeSession("MyTonWallet");
  await approveTransaction(session, "destination", 0.25);
  await approveTransaction(session, "destination", 0.5);
  assert.equal(session.requests.length, 2);
  assert.equal(session.requests[0].messages[0].amount, "250000000");
  assert.equal(session.requests[1].messages[0].amount, "500000000");
  assert.equal(session.requests[0].network, "-239");
  assert.ok(session.requests.every((request) => Number(request.validUntil) > 0));
});

test("Tonkeeper, Gram Wallet and other TON Connect wallets are not provider-name restricted", () => {
  for (const walletName of ["Tonkeeper", "Gram Wallet", "Other TON Wallet"]) {
    const { context } = makeSession(walletName);
    assert.equal(context.activeTonConnectSession().address, "active-wallet");
  }
});

test("rejects disconnected, mismatched-address and mismatched-network sessions before signing", async () => {
  const session = makeSession("Gram Wallet");
  session.tc.account.address = "different-wallet";
  await assert.rejects(session.context.sendTon("destination", 1), /stimmt nicht/);
  session.tc.account.address = "active-wallet";
  session.tc.account.chain = "-3";
  await assert.rejects(session.context.sendTon("destination", 1), /mainnet/i);
  session.tc.account.chain = "-239";
  session.tc.connected = false;
  await assert.rejects(session.context.sendTon("destination", 1), /TON-Connect/);
  assert.equal(session.requests.length, 0);
});

test("the Mini App retains authenticated browser sessions but never signs outside TON Connect", () => {
  const scriptStart = html.indexOf("  <script>\n    let userAddress");
  const scriptEnd = html.indexOf("</script>", scriptStart);
  assert.notEqual(scriptStart, -1);
  assert.notEqual(scriptEnd, -1);
  assert.doesNotThrow(() => new Function(html.slice(scriptStart + "  <script>".length, scriptEnd)));
  assert.equal((html.match(/tc\.sendTransaction\(/g) || []).length, 1);
  assert.match(html, /return guardedSend\(\{[\s\S]*Address\.parse\(j\.wallet\)/);
  assert.match(html, /async function sendFarmTx\(p\) \{\s*return guardedSend/);
  assert.match(html, /applySessionUser\(\);/);
  const parallel = fs.readFileSync(require.resolve("../src/parallelTonConnect.ts"), "utf8");
  assert.ok(!parallel.includes("appName"));
  assert.match(parallel, /network: account\.chain/);
});
