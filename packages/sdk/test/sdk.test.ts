import { describe, expect, it } from 'vitest';
import {
  buildZip321Uri,
  computeAmountMask,
  computeMaskedAmount,
  computeOrderId,
  computePaymentRef,
  computeReceiverCommitment,
  createWasmUivkDeriver,
  deriveAccountIndex,
  detectInjectedNoirWallet,
  encodeOrchardOnlyUa,
  encodeOrchardOnlyUivk,
  encodeZip316,
  extractOrchardIvk64,
  extractOrchardOnlyReceiver43,
  f4Jumble,
  f4JumbleInv,
  formatPaymentMemo,
  formatZatoshiAsZec,
  parsePaymentMemo,
  parseZecToZatoshi,
  parseZip321Uri,
  unmaskAmount,
  verifyCheckoutOrder,
  ZeckoutNoirClient,
  type CheckoutPayload,
  type OnChainOrder,
  type UivkReceiverDeriver,
} from '../src/index.js';
import type { NoirZcashProvider } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';

const SAMPLE_OPENER = '0x1111111111111111111111111111111111111111' as const;
const SAMPLE_PAYEE = '0x2222222222222222222222222222222222222222' as const;
const SAMPLE_TOKEN = '0x3333333333333333333333333333333333333333' as const;
const SAMPLE_CONTRACT = '0x4444444444444444444444444444444444444444' as const;
const SAMPLE_RELEASE_KEY = '0x5555555555555555555555555555555555555555' as const;
const ZERO_ADDR = '0x0000000000000000000000000000000000000000' as const;
const SAMPLE_NONCE = ('0x' + 'ab'.repeat(32)) as `0x${string}`;
const SAMPLE_SALT = ('0x' + 'cd'.repeat(32)) as `0x${string}`;
const BSC_TESTNET_CHAIN_ID = 97;

function makeBytes(len: number, seed: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = (seed + i * 17) & 0xff;
  return out;
}

function makeFixture(overrides?: Partial<{
  masked: boolean;
  mode: OnChainOrder['mode'];
  deadline: bigint;
  zatoshi: bigint;
  receiver43: Uint8Array;
  uivkBytes: Uint8Array;
}>) {
  const masked = overrides?.masked ?? false;
  const mode = overrides?.mode ?? 'PayerEnforceable';
  const deadline = overrides?.deadline ?? 1_800_000_000n;
  const zatoshi = overrides?.zatoshi ?? 12_500_000n; // 0.125 TAZ
  const receiver43 = overrides?.receiver43 ?? makeBytes(43, 7);
  const uivkBytes = overrides?.uivkBytes ?? makeBytes(64, 99);

  const orderId = computeOrderId(SAMPLE_OPENER, SAMPLE_NONCE);
  const paymentRef = computePaymentRef(BSC_TESTNET_CHAIN_ID, SAMPLE_CONTRACT, orderId);
  const receiverCommitment = computeReceiverCommitment(SAMPLE_SALT, receiver43);
  const zatoshiOrMask = masked ? computeMaskedAmount(zatoshi, SAMPLE_SALT, paymentRef) : zatoshi;
  const receiverUa = encodeOrchardOnlyUa('testnet', receiver43);
  const uivk = encodeOrchardOnlyUivk('testnet', uivkBytes);
  const memo = formatPaymentMemo(paymentRef, 'demo');

  const onChain: OnChainOrder = {
    opener: SAMPLE_OPENER,
    assetKind: 'Erc20',
    asset: SAMPLE_TOKEN,
    amountOrTokenId: 100_000_000_000_000_000_000n,
    payee: SAMPLE_PAYEE,
    receiverCommitment,
    masked,
    zatoshiOrMask,
    deadline,
    droppedAt: 0n,
    releaseKey: SAMPLE_RELEASE_KEY,
    mode,
    notify: ZERO_ADDR,
    status: 'Open',
    settlementKind: 'None',
  };

  const payload: CheckoutPayload = {
    chainId: BSC_TESTNET_CHAIN_ID,
    contractAddress: SAMPLE_CONTRACT,
    orderId,
    openNonce: SAMPLE_NONCE,
    opener: SAMPLE_OPENER,
    payee: SAMPLE_PAYEE,
    assetKind: 'Erc20',
    asset: SAMPLE_TOKEN,
    amountOrTokenId: 100_000_000_000_000_000_000n,
    masked,
    zatoshi,
    zatoshiOrMask,
    saltHex: SAMPLE_SALT,
    receiverUa,
    uivk,
    deadline,
    mode,
    memo,
    zcashNetwork: 'testnet',
  };

  const uivkDeriver: UivkReceiverDeriver = {
    deriveOrchardReceiver43: (candidateUivk, _network, diversifier11) => {
      // Simulated test deriver binds output to both the decoded UIVK bytes and diversifier11
      const parsedIvk = extractOrchardIvk64(candidateUivk, 'testnet');
      if (parsedIvk.length !== 64 || diversifier11.length !== 11) {
        throw new Error('Invalid UIVK or diversifier11');
      }
      if (!parsedIvk.every((b, idx) => b === uivkBytes[idx])) {
        return makeBytes(43, 240);
      }
      const out = new Uint8Array(receiver43);
      out.set(diversifier11, 0);
      return out;
    },
  };

  const healthyRelay = {
    tipHeight: 4_758_600n,
    tipTime: 1_799_990_000 - 30,
    lagSeconds: 30,
    maxAllowedLagSeconds: 600,
  };

  return { onChain, payload, receiver43, uivkDeriver, healthyRelay, paymentRef, orderId };
}

describe('Zeckout SDK crypto & ZIP 316 / ZIP 321 primitives', () => {
  it('computes 64-bit masked amounts with wraparound mod 2^64 (Seam masked.rs parity)', () => {
    const orderId = computeOrderId(SAMPLE_OPENER, SAMPLE_NONCE);
    const ref = computePaymentRef(BSC_TESTNET_CHAIN_ID, SAMPLE_CONTRACT, orderId);
    const r = computeAmountMask(SAMPLE_SALT, ref);
    expect(r).toBeGreaterThanOrEqual(0n);
    expect(r).toBeLessThan(1n << 64n);

    const z = 12_500_000n;
    const m = computeMaskedAmount(z, SAMPLE_SALT, ref);
    expect(unmaskAmount(m, SAMPLE_SALT, ref)).toBe(z);

    // Deterministic account index is uint31
    const idx = deriveAccountIndex(orderId);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(0x80000000);
    expect(deriveAccountIndex(orderId)).toBe(idx);
  });

  it('formats and parses ZEC amounts strictly in 64-bit integer arithmetic', () => {
    expect(formatZatoshiAsZec(100_000_000n)).toBe('1');
    expect(formatZatoshiAsZec(12_500_000n)).toBe('0.125');
    expect(formatZatoshiAsZec(1n)).toBe('0.00000001');
    expect(parseZecToZatoshi('0.125')).toBe(12_500_000n);
    expect(parseZecToZatoshi('21000000')).toBe(2_100_000_000_000_000n);
    expect(() => parseZecToZatoshi('0')).toThrow();
    expect(() => parseZecToZatoshi('0.000000001')).toThrow();
    expect(() => formatZatoshiAsZec(0n)).toThrow();
  });

  it('enforces seam1:<64 lowercase hex> memo format and rejects uppercase or oversized memos', () => {
    const ref = computePaymentRef(BSC_TESTNET_CHAIN_ID, SAMPLE_CONTRACT, computeOrderId(SAMPLE_OPENER, SAMPLE_NONCE));
    const memo = formatPaymentMemo(ref, 'order-note');
    expect(parsePaymentMemo(memo)).toBe(ref);
    expect(parsePaymentMemo(memo.toUpperCase())).toBeNull();
    expect(parsePaymentMemo('wrong1:' + ref.slice(2))).toBeNull();
    expect(() => formatPaymentMemo(ref, 'x'.repeat(500))).toThrow();
  });

  it('round-trips ZIP 316 F4Jumble, Orchard-only UA (G11), and UIVK', () => {
    const msg = makeBytes(61, 3);
    const jumbled = f4Jumble(msg);
    expect(jumbled).not.toEqual(msg);
    expect(f4JumbleInv(jumbled)).toEqual(msg);

    const recv43 = makeBytes(43, 19);
    const ua = encodeOrchardOnlyUa('testnet', recv43);
    expect(ua.startsWith('utest1')).toBe(true);
    expect(extractOrchardOnlyReceiver43(ua, 'testnet')).toEqual(recv43);

    // Wrong network rejected
    expect(() => extractOrchardOnlyReceiver43(ua, 'mainnet')).toThrow(/network mismatch/i);

    // Multi-receiver UA (Orchard + Sapling) MUST be rejected per SPEC G11
    const multiUa = encodeZip316('utest', [
      { typecode: 0x02, data: makeBytes(43, 5) },
      { typecode: 0x03, data: recv43 },
    ]);
    expect(() => extractOrchardOnlyReceiver43(multiUa, 'testnet')).toThrow(/Orchard-only/i);

    // UIVK round-trip
    const ivk64 = makeBytes(64, 41);
    const uivk = encodeOrchardOnlyUivk('testnet', ivk64);
    expect(uivk.startsWith('uivktest1')).toBe(true);
    expect(extractOrchardIvk64(uivk, 'testnet')).toEqual(ivk64);
  });

  it('round-trips ZIP 321 URI with base64url memo', () => {
    const { payload } = makeFixture();
    const uri = buildZip321Uri({
      address: payload.receiverUa,
      zatoshi: payload.zatoshi,
      memo: payload.memo,
      label: 'Zeckout Demo',
    });
    expect(uri.startsWith(`zcash:${payload.receiverUa}?amount=0.125&memo=`)).toBe(true);
    const parsed = parseZip321Uri(uri);
    expect(parsed.address).toBe(payload.receiverUa);
    expect(parsed.zatoshi).toBe(12_500_000n);
    expect(parsed.memo).toBe(payload.memo);
    expect(parsed.label).toBe('Zeckout Demo');
  });
});

describe('Buyer pre-checkout verification (SPEC §3 A3) & adversarial rejections', () => {
  const NOW = 1_799_990_000;

  it('enables Pay for valid plain and masked PayerEnforceable / ProofOnly orders', async () => {
    for (const masked of [false, true]) {
      for (const mode of ['PayerEnforceable', 'ProofOnly'] as const) {
        const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture({ masked, mode });
        const res = await verifyCheckoutOrder({
          payload,
          onChain,
          expectedChainId: BSC_TESTNET_CHAIN_ID,
          expectedContractAddress: SAMPLE_CONTRACT,
          expectedZcashNetwork: 'testnet',
          nowSeconds: NOW,
          bscOpenFinalized: true,
          relayHealth: healthyRelay,
          uivkDeriver,
        });
        expect(res.ok).toBe(true);
        expect(res.payEnabled).toBe(true);
        expect(res.errors).toEqual([]);
        expect(res.computedCommitment).toBe(onChain.receiverCommitment);
        expect(res.verifiedSnapshot?.orderId).toBe(payload.orderId);
      }
    }
  });

  it('ZK-RT-02: fails CLOSED when uivkDeriver, bscOpenFinalized, relayHealth, or zcashNetwork are omitted/invalid', async () => {
    const { onChain, payload, uivkDeriver } = makeFixture();
    // 1. Omitting uivkDeriver, bscOpenFinalized, and relayHealth must hard-lock Pay
    const failClosed = await verifyCheckoutOrder({
      payload: { ...payload, zcashNetwork: 'mainnet' },
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
    });
    expect(failClosed.payEnabled).toBe(false);
    const codes = new Set(failClosed.errors.map((e) => e.code));
    expect(codes.has('BSC_NOT_FINALIZED')).toBe(true);
    expect(codes.has('MISSING_UIVK_DERIVER')).toBe(true);
    expect(codes.has('MISSING_RELAY_HEALTH')).toBe(true);
    expect(codes.has('WRONG_ZCASH_NETWORK')).toBe(true);

    // 2. NaN lagSeconds rejected
    const nanRelay = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: { tipHeight: 1n, tipTime: NOW, lagSeconds: Number.NaN, maxAllowedLagSeconds: 600 },
      uivkDeriver,
    });
    expect(nanRelay.payEnabled).toBe(false);
    expect(nanRelay.errors.some((e) => e.code === 'INVALID_RELAY_HEALTH')).toBe(true);

    // 3. Spoofed lagSeconds=0 with stale tipTime caught via wall-clock reconciliation
    const spoofedLag = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: { tipHeight: 1n, tipTime: NOW - 1200, lagSeconds: 0, maxAllowedLagSeconds: 600 },
      uivkDeriver,
    });
    expect(spoofedLag.payEnabled).toBe(false);
    expect(spoofedLag.errors.some((e) => e.code === 'RELAY_LAGGING')).toBe(true);
  });

  it('ZK-RT-09: rejects unsorted ZIP 316 typecodes, multi-item UIVK, ZIP 321 address injection, and malformed URI encoding', () => {
    // Non-Orchard multi-item UIVK rejected
    const multiUivk = encodeZip316('uivktest', [
      { typecode: 0x02, data: makeBytes(32, 1) },
      { typecode: 0x03, data: makeBytes(64, 2) },
    ]);
    expect(() => extractOrchardIvk64(multiUivk, 'testnet')).toThrow(/Orchard-only/i);

    // ZIP 321 address parameter injection rejected
    expect(() =>
      buildZip321Uri({
        address: 'utest1abc&address.1=evil&amount.1=10',
        zatoshi: 100_000n,
        memo: 'seam1:' + 'aa'.repeat(32),
      }),
    ).toThrow(/disallowed characters/i);

    // Malformed percent encoding throws clean validation error
    expect(() => parseZip321Uri('zcash:utest1validaddr?amount=0.1&label=%E0%A4%A')).toThrow(/percent-encoding/i);
  });

  it('HARD-LOCKS Pay on forged receiverCommitment (TM A6)', async () => {
    const { onChain, payload, uivkDeriver } = makeFixture();
    onChain.receiverCommitment = ('0x' + 'ff'.repeat(32)) as `0x${string}`;

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      uivkDeriver,
    });
    expect(res.payEnabled).toBe(false);
    expect(res.errors.some((e) => e.code === 'COMMITMENT_MISMATCH')).toBe(true);
  });

  it('HARD-LOCKS Pay when UIVK derives a different receiver than checkout UA (TM A6)', async () => {
    const { onChain, payload } = makeFixture();
    const lyingDeriver: UivkReceiverDeriver = {
      deriveOrchardReceiver43: () => makeBytes(43, 222),
    };

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      uivkDeriver: lyingDeriver,
    });
    expect(res.payEnabled).toBe(false);
    expect(res.errors.some((e) => e.code === 'UIVK_RECEIVER_MISMATCH')).toBe(true);
    expect(res.errors.some((e) => e.code === 'COMMITMENT_MISMATCH')).toBe(true);
  });

  it('HARD-LOCKS Pay on wrong chainId, wrong contract, or unfinalized BSC open tx', async () => {
    const { onChain, payload, uivkDeriver } = makeFixture();
    payload.chainId = 56; // BSC mainnet instead of 97
    payload.contractAddress = '0x9999999999999999999999999999999999999999';

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: false,
      uivkDeriver,
    });
    expect(res.payEnabled).toBe(false);
    const codes = new Set(res.errors.map((e) => e.code));
    expect(codes.has('WRONG_CHAIN')).toBe(true);
    expect(codes.has('WRONG_CONTRACT')).toBe(true);
    expect(codes.has('BSC_NOT_FINALIZED')).toBe(true);
  });

  it('HARD-LOCKS Pay on expired order, past safe pay time, stale status, and lagging relay', async () => {
    const { onChain, payload, uivkDeriver } = makeFixture({ deadline: BigInt(NOW - 10) });
    onChain.status = 'Settled';

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      relayHealth: { tipHeight: 4_758_000n, tipTime: NOW - 1200, lagSeconds: 1200, maxAllowedLagSeconds: 600 },
      uivkDeriver,
    });
    expect(res.payEnabled).toBe(false);
    const codes = new Set(res.errors.map((e) => e.code));
    expect(codes.has('ORDER_EXPIRED')).toBe(true);
    expect(codes.has('ORDER_NOT_OPEN')).toBe(true);
    expect(codes.has('RELAY_LAGGING')).toBe(true);
  });

  it('HARD-LOCKS Pay on tampered masked amount M (TM A7) and mismatched memo paymentRef', async () => {
    const { onChain, payload, uivkDeriver } = makeFixture({ masked: true });
    onChain.zatoshiOrMask = (onChain.zatoshiOrMask + 1n) & ((1n << 64n) - 1n);
    payload.memo = 'seam1:' + '00'.repeat(32);

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      uivkDeriver,
    });
    expect(res.payEnabled).toBe(false);
    const codes = new Set(res.errors.map((e) => e.code));
    expect(codes.has('MASKED_AMOUNT_MISMATCH')).toBe(true);
    expect(codes.has('MEMO_REF_MISMATCH')).toBe(true);
  });

  it('HARD-LOCKS Pay on reused per-order account index (TM A21)', async () => {
    const { onChain, payload, uivkDeriver, orderId } = makeFixture();
    const used = new Set<number>([deriveAccountIndex(orderId)]);

    const res = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      uivkDeriver,
      usedAccountIndices: used,
    });
    expect(res.payEnabled).toBe(false);
    expect(res.errors.some((e) => e.code === 'ACCOUNT_INDEX_REUSED')).toBe(true);
  });
});

describe('ZeckoutNoirClient (@rhea-finance/zcash-wallet-adapter integration)', () => {
  const NOW = 1_799_990_000;

  function createMockProvider(sentCalls: unknown[]): NoirZcashProvider {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    return {
      request: async <T>({ method, params }: { method: string; params?: readonly unknown[] }): Promise<T> => {
        if (method === 'zcash_requestAccounts' || method === 'zcash_getAccounts') {
          return {
            transparent: 'tmTestTransparentAddr',
            shielded: 'utest1shieldedpayeraddr',
          } as T;
        }
        if (method === 'zcash_sendTransaction') {
          sentCalls.push(params?.[0]);
          return '8f71f63e6cb9dcef7d7c93e66d4c192fca2ba3391e2a995daea4ede27bd63a49' as T;
        }
        if (method === 'zcash_disconnect') {
          return undefined as T;
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      },
      on: (event, cb) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
      },
      removeListener: (event, cb) => {
        listeners.get(event)?.delete(cb);
      },
    };
  }

  it('connects via real NoirZcashWalletAdapter and sends shielded ZEC with exact memo', async () => {
    const sent: unknown[] = [];
    const client = new ZeckoutNoirClient({
      network: 'testnet',
      provider: createMockProvider(sent),
      nowSeconds: () => NOW,
    });

    const conn = await client.connect();
    expect(conn.shielded).toBe('utest1shieldedpayeraddr');
    expect(client.isConnected).toBe(true);
    expect(client.chainId).toBe('zcash:testnet');

    const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture();
    const verification = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver,
    });
    expect(verification.payEnabled).toBe(true);

    const receipt = await client.payVerifiedCheckout(verification, payload);
    expect(receipt.txid).toBe('8f71f63e6cb9dcef7d7c93e66d4c192fca2ba3391e2a995daea4ede27bd63a49');
    expect(receipt.amountZec).toBe('0.125');
    expect(receipt.fundingSource).toBe('shielded');
    expect(sent).toEqual([
      {
        to: payload.receiverUa,
        amount: '0.125',
        memo: payload.memo,
        fundingSource: 'shielded',
      },
    ]);

    // ZIP 321 fallback also works when verified
    const uri = client.buildZip321Fallback(verification, payload);
    expect(uri.startsWith(`zcash:${payload.receiverUa}?amount=0.125&memo=`)).toBe(true);
  });

  it('ZK-RT-03: blocks mutated/swapped payload AND blocks expired checkout on live wall clock', async () => {
    const sent: unknown[] = [];
    let currentClock = NOW;
    const client = new ZeckoutNoirClient({
      network: 'testnet',
      provider: createMockProvider(sent),
      nowSeconds: () => currentClock,
    });
    await client.connect();

    const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture();
    const verification = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver,
    });
    expect(verification.payEnabled).toBe(true);

    // 1. Mutating payload zatoshi or receiverUa after verification MUST be rejected
    const mutatedPayload = { ...payload, zatoshi: payload.zatoshi + 1n };
    await expect(client.payVerifiedCheckout(verification, mutatedPayload)).rejects.toThrow(/snapshot/i);
    expect(() => client.buildZip321Fallback(verification, mutatedPayload)).toThrow(/snapshot/i);

    // 2. Advancing wall clock past latestSafePayTime MUST reject both NoirWallet pay and ZIP 321 URI (TM A19)
    currentClock = verification.latestSafePayTime + 1;
    await expect(client.payVerifiedCheckout(verification, payload)).rejects.toThrow(/expired/i);
    expect(() => client.buildZip321Fallback(verification, payload)).toThrow(/expired/i);
    expect(sent).toHaveLength(0);
  });

  it('REFUSES to send via NoirWallet or build ZIP 321 URI when verification failed', async () => {
    const sent: unknown[] = [];
    const client = new ZeckoutNoirClient({
      network: 'testnet',
      provider: createMockProvider(sent),
      nowSeconds: () => NOW,
    });
    await client.connect();

    const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture();
    onChain.receiverCommitment = ('0x' + '00'.repeat(32)) as `0x${string}`;
    const failedVerification = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver,
    });
    expect(failedVerification.payEnabled).toBe(false);

    await expect(client.payVerifiedCheckout(failedVerification, payload)).rejects.toThrow(
      /COMMITMENT_MISMATCH/,
    );
    expect(() => client.buildZip321Fallback(failedVerification, payload)).toThrow(/COMMITMENT_MISMATCH/);
    expect(sent.length).toBe(0);
  });

  it('REFUSES to pay when NoirWallet network mismatches checkout payload network', async () => {
    const sent: unknown[] = [];
    const mainnetClient = new ZeckoutNoirClient({
      network: 'mainnet',
      provider: createMockProvider(sent),
      nowSeconds: () => NOW,
    });
    await mainnetClient.connect();

    const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture(); // testnet payload
    const verification = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver,
    });

    await expect(mainnetClient.payVerifiedCheckout(verification, payload)).rejects.toThrow(/network/i);
    expect(sent.length).toBe(0);
  });

  it('auto-discovers injected window.noirwallet.zcash provider & noirwallet#initialized event (adapter 0.2.14)', async () => {
    const sent: unknown[] = [];
    const mockZcash = createMockProvider(sent);
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const fakeWindow: {
      noirwallet?: { isNoirWallet: boolean; version?: string; zcash: NoirZcashProvider };
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
    } = {
      addEventListener: (type, listener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener: (type, listener) => {
        listeners.get(type)?.delete(listener);
      },
    };

    expect(detectInjectedNoirWallet(fakeWindow).detected).toBe(false);

    const client = new ZeckoutNoirClient({
      network: 'testnet',
      window: fakeWindow,
      detectionTimeout: 500,
      nowSeconds: () => NOW,
    });

    // Simulate extension injecting asynchronously and dispatching noirwallet#initialized
    const detectPromise = client.detect();
    fakeWindow.noirwallet = {
      isNoirWallet: true,
      version: '2.3.1',
      zcash: mockZcash,
    };
    for (const cb of listeners.get('noirwallet#initialized') ?? []) {
      if (typeof cb === 'function') cb(new Event('noirwallet#initialized'));
      else cb.handleEvent(new Event('noirwallet#initialized'));
    }

    expect(await detectPromise).toBe(true);
    expect(client.extensionVersion).toBe('2.3.1');
    expect(detectInjectedNoirWallet(fakeWindow)).toMatchObject({
      detected: true,
      version: '2.3.1',
    });

    const conn = await client.connect();
    expect(conn.shielded).toBe('utest1shieldedpayeraddr');

    const { onChain, payload, uivkDeriver, healthyRelay } = makeFixture();
    const verification = await verifyCheckoutOrder({
      payload,
      onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver,
    });
    const receipt = await client.payVerifiedCheckout(verification, payload);
    expect(receipt.fundingSource).toBe('shielded');
    expect(sent).toHaveLength(1);
  });

  it('v2 WASM Pallas UIVK deriver (orchard 0.17) derives canonical 43-byte receiver and passes full A3 gate', async () => {
    const wasmDeriver = createWasmUivkDeriver();
    // Valid canonical Pallas scalar ivk (dk = 0x01..0x20, ivk = 1 in LE -> canonical NonZeroPallasBase)
    const ivk64 = new Uint8Array(64);
    for (let i = 0; i < 32; i++) ivk64[i] = i + 1;
    ivk64[32] = 1;
    const uivk = encodeOrchardOnlyUivk('testnet', ivk64);
    const d11 = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    const derived = await wasmDeriver.deriveOrchardReceiver43(uivk, 'testnet', d11);
    expect(derived.length).toBe(43);
    expect(derived.slice(0, 11)).toEqual(d11);
    // Deterministic across invocations
    const derived2 = await wasmDeriver.deriveOrchardReceiver43(uivk, 'testnet', d11);
    expect(derived2).toEqual(derived);

    // Changing diversifier or IVK changes pk_d on Pallas curve
    const d11Alt = new Uint8Array([2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const derivedAlt = await wasmDeriver.deriveOrchardReceiver43(uivk, 'testnet', d11Alt);
    expect(derivedAlt.slice(11)).not.toEqual(derived.slice(11));

    // All-zero scalar ivk MUST be rejected by orchard::keys::IncomingViewingKey::from_bytes
    const zeroIvk64 = new Uint8Array(64);
    const badUivk = encodeOrchardOnlyUivk('testnet', zeroIvk64);
    await expect(wasmDeriver.deriveOrchardReceiver43(badUivk, 'testnet', d11)).rejects.toThrow(/rejected/i);

    // End-to-end A3 checkout verification with real WASM deriver
    const ua = encodeOrchardOnlyUa('testnet', derived);
    const { onChain, payload, healthyRelay } = makeFixture();
    const realCommitment = computeReceiverCommitment(payload.saltHex, derived);
    const wasmOrder: OnChainOrder = { ...onChain, receiverCommitment: realCommitment };
    const wasmPayload: CheckoutPayload = { ...payload, receiverUa: ua, uivk };

    const res = await verifyCheckoutOrder({
      payload: wasmPayload,
      onChain: wasmOrder,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: SAMPLE_CONTRACT,
      expectedZcashNetwork: 'testnet',
      nowSeconds: NOW,
      bscOpenFinalized: true,
      relayHealth: healthyRelay,
      uivkDeriver: wasmDeriver,
    });
    expect(res.ok).toBe(true);
    expect(res.payEnabled).toBe(true);
  });
});
