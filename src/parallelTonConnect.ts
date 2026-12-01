import { TonConnectUI } from '@tonconnect/ui';

export interface TgramDualStackConfig {
  manifestUrl: string;
  vaultAddress: string; // Wird dynamisch aus extensions.json gezogen
  ownerRawPrefix: string; // "0:e4fb51"
  isDashboardScreen2: boolean; // Screen 1 = false
  onOwnerVerified: (rawAddress: string) => void;
}

export function initParallelTonConnect(config: TgramDualStackConfig) {
  const tonConnectUI = new TonConnectUI({
    manifestUrl: config.manifestUrl,
    ...(config.isDashboardScreen2 ? { buttonRootId: 'tgram-dual-wallet-slot' } : {})
  });

  tonConnectUI.setConnectRequestParameters({
    state: 'ready',
    value: { tonProof: `rfof-tgram-auth-${Date.now()}` }
  });

  tonConnectUI.onStatusChange((wallet) => {
    if (!wallet) return;
    const connectedRaw = wallet.account.address.toLowerCase();
    const ownerRaw = config.ownerRawPrefix.toLowerCase();
    // Only a full raw address (workchain:64 hex) identifies the owner; a prefix can be brute-forced.
    if (/^-?\d+:[0-9a-f]{64}$/.test(ownerRaw) && connectedRaw === ownerRaw) {
      config.onOwnerVerified(connectedRaw);
    }
  });

  async function sendParallelTonTransfer(amountTon: number) {
    if (typeof amountTon !== 'number' || !Number.isFinite(amountTon) || amountTon <= 0 || amountTon > 1_000_000) {
      throw new Error('Ungueltiger TON-Betrag');
    }
    const nanoTon = BigInt(Math.round(amountTon * 1e9)).toString();
    if (nanoTon === '0') throw new Error('Ungueltiger TON-Betrag');
    return await tonConnectUI.sendTransaction({
      validUntil: Math.floor(Date.now() / 1000) + 300,
      messages: [{ address: config.vaultAddress, amount: nanoTon }]
    });
  }

  return { tonConnectUI, sendParallelTonTransfer };
}
