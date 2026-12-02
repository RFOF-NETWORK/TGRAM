import { TonConnectUI } from '@tonconnect/ui';

export interface TgramDualStackConfig {
  manifestUrl: string;
  vaultAddress: string; // Wird dynamisch aus extensions.json gezogen
  ownerRawPrefix: string; // "0:e4fb51"
  isDashboardScreen2: boolean; // Screen 1 = false
  onOwnerVerified: (rawAddress: string) => void;
  tonProofUrl?: string;
}

const DEFAULT_TONPROOF_URL = 'https://tgram-tau.vercel.app/api/tonproof';

export function initParallelTonConnect(config: TgramDualStackConfig) {
  const tonProofUrl = config.tonProofUrl || DEFAULT_TONPROOF_URL;
  const tonConnectUI = new TonConnectUI({
    manifestUrl: config.manifestUrl,
    ...(config.isDashboardScreen2 ? { buttonRootId: 'tgram-dual-wallet-slot' } : {})
  });

  // The payload is issued and later checked by the server, so the proof cannot be forged client-side.
  async function requestProof() {
    tonConnectUI.setConnectRequestParameters({ state: 'loading' });
    try {
      const { payload } = await (await fetch(tonProofUrl)).json();
      tonConnectUI.setConnectRequestParameters(payload ? { state: 'ready', value: { tonProof: payload } } : null);
    } catch {
      tonConnectUI.setConnectRequestParameters(null);
    }
  }
  if (!tonConnectUI.connected) requestProof();

  tonConnectUI.onStatusChange(async (wallet) => {
    if (!wallet) { requestProof(); return; }
    const tp = wallet.connectItems?.tonProof;
    if (!tp || !('proof' in tp)) return;
    try {
      const r = await fetch(tonProofUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: wallet.account, proof: tp.proof })
      });
      const d = await r.json();
      if (r.ok && d.owner === true && typeof d.address === 'string') config.onOwnerVerified(d.address);
    } catch {}
  });

  async function sendParallelTonTransfer(amountTon: number) {
    const wallet = tonConnectUI.wallet;
    const account = tonConnectUI.account;
    if (!tonConnectUI.connected || !wallet || !account) {
      throw new Error('Bitte zuerst eine TON-Connect-Wallet verbinden.');
    }
    if (typeof amountTon !== 'number' || !Number.isFinite(amountTon) || amountTon <= 0 || amountTon > 1_000_000) {
      throw new Error('Ungueltiger TON-Betrag');
    }
    const nanoTon = BigInt(Math.round(amountTon * 1e9)).toString();
    if (nanoTon === '0') throw new Error('Ungueltiger TON-Betrag');
    return await tonConnectUI.sendTransaction({
      validUntil: Math.floor(Date.now() / 1000) + 300,
      network: account.chain,
      messages: [{ address: config.vaultAddress, amount: nanoTon }]
    });
  }

  return { tonConnectUI, sendParallelTonTransfer };
}
