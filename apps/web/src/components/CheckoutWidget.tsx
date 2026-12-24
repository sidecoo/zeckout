import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  detectInjectedNoirWallet,
  formatZatoshiAsZec,
  stripToOrchardOnlyUa,
  verifyCheckoutOrder,
  ZeckoutNoirClient,
  type CheckoutVerificationResult,
  type DetectedNoirWallet,
  type NoirZcashProvider,
  type OrderMode,
  type ZcashNetwork,
  type ZeckoutPaymentReceipt,
} from '@zeckout/sdk';
import {
  applyTamperScenario,
  BSC_TESTNET_CHAIN_ID,
  buildOrderBundle,
  DAY1_NU8_FAUCET_TXID,
  formatZecAmount,
  STORE_PRODUCTS,
  truncateHex,
  ZECKOUT_ORDERS_TESTNET,
  type OrderBundle,
  type TamperScenario,
} from '../data/catalog.js';
import { CopyIcon, LockAlertIcon, ShieldCheckIcon } from './Icons.js';
import { buildVerifyPageUrl, triggerReceiptDownload } from '../lib/receipt.js';

export interface CheckoutWidgetProps {
  productId?: string;
  initialMode?: OrderMode;
  initialTamper?: TamperScenario;
  /** Optional deterministic clock provider (unix seconds) for tests; defaults to live Date.now(). */
  nowSeconds?: number;
  nowProvider?: () => number;
  deadlineOffsetSeconds?: number;
  onVerificationChange?: (result: CheckoutVerificationResult, tamper: TamperScenario) => void;
  onPaid?: (receipt: ZeckoutPaymentReceipt, rpcPayload: Record<string, unknown>) => void;
}

const TRUST_MODE_COPY: Record<
  OrderMode,
  { title: string; badge: string; settlesBy: string; trustNote: string }
> = {
  PayerEnforceable: {
    title: 'Payer-enforceable',
    badge: 'Default',
    settlesBy: 'Seller release OR anyone’s Groth16 proof',
    trustNote:
      'You trust nothing about the seller once paid before the safe cutoff. Your browser verifies the per-order UIVK and commitment before Pay unlocks.',
  },
  ProofOnly: {
    title: 'Proof-only',
    badge: 'releaseAllowed=false',
    settlesBy: 'RISC Zero Groth16 proof -> finalize only',
    trustNote:
      'Seller release and EIP-712 releaseWithSig are disabled on-chain. Settlement happens solely by proving shielded ZEC inclusion against the BSC header relay.',
  },
  OpenerTrusted: {
    title: 'Opener-trusted',
    badge: 'Release only',
    settlesBy: 'Seller release only (no ZK proof path)',
    trustNote:
      'You must trust the seller to release the escrowed BSC asset, like a traditional checkout. Used only for legacy non-Ironwood spends.',
  },
};

const TAMPER_PRESETS: readonly { id: TamperScenario; label: string }[] = [
  { id: 'honest', label: 'Honest Order' },
  { id: 'tamper-uivk', label: 'Simulate Lying Merchant (Tamper UIVK)' },
  { id: 'tamper-commitment', label: 'Tamper Commitment' },
  { id: 'tamper-mask', label: 'Tamper Masked M' },
  { id: 'multi-receiver-ua', label: 'Non-Orchard UA (G11)' },
  { id: 'stale-relay', label: 'Lagging Relay (G09)' },
];

function createDemoNoirProvider(
  onCaptureRpc: (rpcParams: Record<string, unknown>) => void,
): NoirZcashProvider {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    request: async <T,>({
      method,
      params,
    }: {
      method: string;
      params?: readonly unknown[];
    }): Promise<T> => {
      if (method === 'zcash_requestAccounts' || method === 'zcash_getAccounts') {
        return {
          transparent: 'tmZeckoutDemoTransparentTestnet001',
          shielded: 'utest1zeckoutdemopayerironwoodshielded0001',
        } as T;
      }
      if (method === 'zcash_sendTransaction') {
        const req = (params?.[0] ?? {}) as Record<string, unknown>;
        onCaptureRpc(req);
        return DAY1_NU8_FAUCET_TXID as T;
      }
      if (method === 'zcash_disconnect') {
        return undefined as T;
      }
      throw new Error(`Unsupported NoirWallet RPC method: ${method}`);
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

function QrSvg({ value }: { value: string }) {
  const matrix = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    return {
      size: qr.modules.size,
      data: qr.modules.data,
    };
  }, [value]);

  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (matrix.data[y * matrix.size + x]) {
        cells.push({ x, y });
      }
    }
  }

  return (
    <svg
      viewBox={`-2 -2 ${matrix.size + 4} ${matrix.size + 4}`}
      role="img"
      aria-label="ZIP 321 shielded Zcash payment QR code"
      shapeRendering="crispEdges"
    >
      <rect x={-2} y={-2} width={matrix.size + 4} height={matrix.size + 4} fill="#FAF8F3" />
      {cells.map((cell) => (
        <rect key={`${cell.x}-${cell.y}`} x={cell.x} y={cell.y} width={1} height={1} fill="#141518" />
      ))}
    </svg>
  );
}

export function CheckoutWidget({
  productId = 'bep20-quota',
  initialMode,
  initialTamper = 'honest',
  nowSeconds,
  nowProvider,
  deadlineOffsetSeconds = 3600,
  onVerificationChange,
  onPaid,
}: CheckoutWidgetProps) {
  const product = useMemo(
    () => STORE_PRODUCTS.find((p) => p.id === productId) ?? STORE_PRODUCTS[0]!,
    [productId],
  );

  const readLiveNow = () => nowProvider?.() ?? nowSeconds ?? Math.floor(Date.now() / 1000);

  const [selectedMode, setSelectedMode] = useState<OrderMode>(initialMode ?? product.defaultMode);
  const [tamper, setTamper] = useState<TamperScenario>(initialTamper);
  const [walletNetwork, setWalletNetwork] = useState<ZcashNetwork>('testnet');
  const [orderCreatedAt, setOrderCreatedAt] = useState<number>(() => readLiveNow());
  const [liveNow, setLiveNow] = useState<number>(() => readLiveNow());
  const [verification, setVerification] = useState<CheckoutVerificationResult | null>(null);
  const [paying, setPaying] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ZeckoutPaymentReceipt | null>(null);
  const [usedDemoProvider, setUsedDemoProvider] = useState(false);
  const [capturedRpc, setCapturedRpc] = useState<Record<string, unknown> | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [showQr, setShowQr] = useState(true);
  const [injectedNoir, setInjectedNoir] = useState<DetectedNoirWallet>(() =>
    detectInjectedNoirWallet(),
  );

  // Detect NoirWallet browser extension (window.noirwallet.zcash) including async noirwallet#initialized
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refreshDetected = () => {
      setInjectedNoir(detectInjectedNoirWallet());
    };
    refreshDetected();
    window.addEventListener('noirwallet#initialized', refreshDetected);
    return () => {
      window.removeEventListener('noirwallet#initialized', refreshDetected);
    };
  }, []);

  // Live 1-second wall clock tick (ZK-RT-03 / TM A19) so expired orders auto-lock
  useEffect(() => {
    if (nowSeconds !== undefined && !nowProvider) {
      setLiveNow(nowSeconds);
      return;
    }
    const timer = window.setInterval(() => {
      setLiveNow(readLiveNow());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [nowSeconds, nowProvider]);

  useEffect(() => {
    const startTs = readLiveNow();
    setOrderCreatedAt(startTs);
    setLiveNow(startTs);
    setSelectedMode(initialMode ?? product.defaultMode);
    setTamper(initialTamper);
    setReceipt(null);
    setPaymentError(null);
    setCapturedRpc(null);
  }, [product, initialMode, initialTamper, deadlineOffsetSeconds]);

  const activeBundle: OrderBundle = useMemo(() => {
    const honest = buildOrderBundle(product, {
      modeOverride: selectedMode,
      nowSeconds: orderCreatedAt,
      deadlineOffsetSeconds,
    });
    const tampered = applyTamperScenario(honest, tamper);
    // Keep relay tip advancing cleanly in honest mode while preserving stale-relay lag in tamper mode
    if (tamper !== 'stale-relay') {
      return {
        ...tampered,
        relayHealth: {
          ...tampered.relayHealth,
          tipTime: liveNow - 42,
          lagSeconds: 42,
        },
      };
    }
    return tampered;
  }, [product, selectedMode, tamper, orderCreatedAt, deadlineOffsetSeconds, liveNow]);

  useEffect(() => {
    let cancelled = false;
    void verifyCheckoutOrder({
      payload: activeBundle.payload,
      onChain: activeBundle.onChain,
      expectedChainId: BSC_TESTNET_CHAIN_ID,
      expectedContractAddress: ZECKOUT_ORDERS_TESTNET,
      expectedZcashNetwork: 'testnet',
      nowSeconds: liveNow,
      bscOpenFinalized: true,
      relayHealth: activeBundle.relayHealth,
      uivkDeriver: activeBundle.uivkDeriver,
    }).then((result) => {
      if (!cancelled) {
        setVerification(result);
        onVerificationChange?.(result, tamper);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeBundle, liveNow, tamper, onVerificationChange]);

  const zip321Uri = useMemo(() => {
    if (!verification || !verification.payEnabled) return null;
    try {
      const helperClient = new ZeckoutNoirClient({
        network: 'testnet',
        provider: createDemoNoirProvider(() => {}),
        nowSeconds: () => liveNow,
      });
      return helperClient.buildZip321Fallback(
        verification,
        activeBundle.payload,
        `Zeckout ${product.sku} (pay before ${new Date(
          verification.latestSafePayTime * 1000,
        ).toISOString()}, hint only)`,
      );
    } catch {
      return null;
    }
  }, [verification, activeBundle.payload, product.sku, liveNow]);

  const errorCodes = useMemo(
    () => new Set(verification?.errors.map((e) => e.code) ?? []),
    [verification],
  );

  const strippedUaPreview = useMemo(() => {
    if (!errorCodes.has('UA_NOT_ORCHARD_ONLY')) return null;
    try {
      return stripToOrchardOnlyUa(activeBundle.payload.receiverUa, activeBundle.payload.zcashNetwork);
    } catch {
      return null;
    }
  }, [errorCodes, activeBundle.payload.receiverUa, activeBundle.payload.zcashNetwork]);

  const payEnabled = Boolean(verification?.payEnabled);
  const modeInfo = TRUST_MODE_COPY[selectedMode];
  const hasInjectedNoir = injectedNoir.detected;
  const isLoopbackIp =
    typeof window !== 'undefined' && window.location.hostname === '127.0.0.1';

  async function handlePayWithNoirWallet() {
    setPaying(true);
    setPaymentError(null);
    let lastRpc: Record<string, unknown> = {};
    try {
      // ZK-RT-03 / TM A19: always re-read live wall clock and re-verify order right before signing
      const freshNow = readLiveNow();
      setLiveNow(freshNow);
      const freshVerification = await verifyCheckoutOrder({
        payload: activeBundle.payload,
        onChain: activeBundle.onChain,
        expectedChainId: BSC_TESTNET_CHAIN_ID,
        expectedContractAddress: ZECKOUT_ORDERS_TESTNET,
        expectedZcashNetwork: 'testnet',
        nowSeconds: freshNow,
        bscOpenFinalized: true,
        relayHealth: activeBundle.relayHealth,
        uivkDeriver: activeBundle.uivkDeriver,
      });
      setVerification(freshVerification);

      const detectedNow = detectInjectedNoirWallet();
      setInjectedNoir(detectedNow);
      const isSimulated = !detectedNow.detected;
      const client = new ZeckoutNoirClient({
        network: walletNetwork,
        nowSeconds: () => freshNow,
        ...(isSimulated
          ? {
              provider: createDemoNoirProvider((rpc) => {
                lastRpc = rpc;
              }),
            }
          : {}),
      });
      if (!isSimulated) {
        await client.detect();
        lastRpc = {
          to: activeBundle.payload.receiverUa,
          amount: formatZatoshiAsZec(activeBundle.payload.zatoshi),
          memo: activeBundle.payload.memo,
          fundingSource: 'shielded',
        };
      }
      await client.connect();
      const payReceipt = await client.payVerifiedCheckout(freshVerification, activeBundle.payload);
      setUsedDemoProvider(isSimulated);
      setReceipt(payReceipt);
      setCapturedRpc(lastRpc);
      onPaid?.(payReceipt, lastRpc);
    } catch (err) {
      setPaymentError((err as Error).message);
    } finally {
      setPaying(false);
    }
  }

  async function handleCopyUri() {
    if (!zip321Uri) return;
    try {
      await navigator.clipboard?.writeText(zip321Uri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      setCopiedUri(false);
    }
  }

  const checks = [
    {
      name: 'Chain, Finality & Escrow Contract',
      pass:
        !errorCodes.has('BSC_NOT_FINALIZED') &&
        !errorCodes.has('WRONG_CHAIN') &&
        !errorCodes.has('WRONG_CONTRACT'),
      detail: `BSC Testnet (${activeBundle.payload.chainId}) · ${truncateHex(
        activeBundle.payload.contractAddress,
      )} · open finalized`,
    },
    {
      name: 'Order Identity, Payee & Escrowed Asset',
      pass:
        !errorCodes.has('ORDER_ID_MISMATCH') &&
        !errorCodes.has('ORDER_NOT_OPEN') &&
        !errorCodes.has('PAYEE_MISMATCH') &&
        !errorCodes.has('ASSET_MISMATCH') &&
        !errorCodes.has('AMOUNT_MISMATCH'),
      detail: `${product.bscAssetLabel} (${activeBundle.onChain.assetKind}) -> payee ${truncateHex(
        activeBundle.onChain.payee,
      )} · account #${activeBundle.accountIndex}`,
    },
    {
      name: 'ZIP 316 Orchard-Only UA (SPEC G11)',
      pass: !errorCodes.has('INVALID_UA') && !errorCodes.has('UA_NOT_ORCHARD_ONLY'),
      detail: `Bech32m + F4Jumble decoded · ${truncateHex(activeBundle.payload.receiverUa, 14, 10)}`,
    },
    {
      name: 'UIVK -> Receiver43 -> keccak256(salt32 || receiver43) == on-chain commitment',
      pass:
        !errorCodes.has('MISSING_UIVK') &&
        !errorCodes.has('MISSING_UIVK_DERIVER') &&
        !errorCodes.has('INVALID_UIVK') &&
        !errorCodes.has('UIVK_RECEIVER_MISMATCH') &&
        !errorCodes.has('COMMITMENT_MISMATCH'),
      detail: verification?.computedCommitment
        ? `computed ${truncateHex(verification.computedCommitment, 12, 8)} vs on-chain ${truncateHex(
            activeBundle.onChain.receiverCommitment,
            12,
            8,
          )} (real orchard 0.17 Rust/WASM Pallas curve)`
        : 'Verification failed or pending',
    },
    {
      name: activeBundle.onChain.masked
        ? 'Masked ZEC Amount M = (Z + R) mod 2^64 (SPEC G05 / A7)'
        : 'Plain ZEC Amount Threshold (Journal v1)',
      pass: !errorCodes.has('MASKED_AMOUNT_MISMATCH') && !errorCodes.has('INVALID_ZATOSHI'),
      detail: activeBundle.onChain.masked
        ? `Z = ${formatZecAmount(activeBundle.payload.zatoshi)} · on-chain M = ${activeBundle.onChain.zatoshiOrMask.toString()}`
        : `Z = ${formatZecAmount(activeBundle.payload.zatoshi)} (${activeBundle.payload.zatoshi.toString()} zatoshi)`,
    },
    {
      name: 'Memo Binding (seam1:<64 hex paymentRef>)',
      pass: !errorCodes.has('INVALID_MEMO') && !errorCodes.has('MEMO_REF_MISMATCH'),
      detail: truncateHex(activeBundle.payload.memo, 22, 12),
    },
    {
      name: 'Deadline, Safe Pay Cutoff & Relay Lag (G09 / G13 / A19)',
      pass:
        !errorCodes.has('ORDER_EXPIRED') &&
        !errorCodes.has('PAST_SAFE_PAY_TIME') &&
        !errorCodes.has('MISSING_RELAY_HEALTH') &&
        !errorCodes.has('INVALID_RELAY_HEALTH') &&
        !errorCodes.has('RELAY_LAGGING'),
      detail: `Safe pay remaining: ${Math.max(
        0,
        (verification?.latestSafePayTime ?? liveNow) - liveNow,
      )}s · relay tip #${activeBundle.relayHealth.tipHeight.toString()} · lag ${activeBundle.relayHealth.lagSeconds}s / max ${activeBundle.relayHealth.maxAllowedLagSeconds}s`,
    },
  ];

  return (
    <div className="zk-shell" part="panel" data-testid="zeckout-widget">
      <div className="zk-top">
        <div>
          <h3 className="zk-order-title">
            {product.title} — {product.bscAssetLabel}
          </h3>
          <p className="zk-order-sub">
            orderId {truncateHex(activeBundle.payload.orderId, 14, 8)} · paymentRef{' '}
            {truncateHex(verification?.computedPaymentRef ?? '0x00', 12, 8)}
          </p>
        </div>
        <span
          className={`zk-status-pill ${payEnabled ? 'zk-status-pill--ok' : 'zk-status-pill--locked'}`}
          data-testid="a3-status-badge"
        >
          {payEnabled ? <ShieldCheckIcon size={15} /> : <LockAlertIcon size={15} />}
          {payEnabled ? 'A3 Gate Verified' : 'Pay Hard-Locked'}
        </span>
      </div>

      <div className="zk-layout">
        {/* Left Column: Pre-Checkout Cryptographic Verification Gate (SPEC §3 A3) */}
        <div className="zk-section">
          <p className="zk-section-label">1. Settlement Trust Mode (SPEC §3 G02)</p>
          <div className="zk-mode-row" role="group" aria-label="Settlement trust mode">
            {(['PayerEnforceable', 'ProofOnly', 'OpenerTrusted'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className="zk-mode-btn"
                aria-pressed={selectedMode === mode}
                onClick={() => {
                  setSelectedMode(mode);
                  setReceipt(null);
                  setPaymentError(null);
                }}
              >
                <strong>{TRUST_MODE_COPY[mode].title}</strong>
                <span>{TRUST_MODE_COPY[mode].badge}</span>
              </button>
            ))}
          </div>
          <div className="zk-trust-banner" data-testid="trust-mode-summary">
            <strong>{modeInfo.title}:</strong> {modeInfo.settlesBy}. {modeInfo.trustNote}
          </div>

          <p className="zk-section-label">2. Adversarial Merchant Tamper Test (Live @zeckout/sdk)</p>
          <div className="zk-tamper-bar" role="group" aria-label="Simulate merchant tampering">
            {TAMPER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`zk-tamper-btn ${preset.id === 'honest' ? 'zk-tamper-btn--honest' : ''}`}
                aria-pressed={tamper === preset.id}
                data-testid={`tamper-${preset.id}`}
                onClick={() => {
                  setTamper(preset.id);
                  setReceipt(null);
                  setPaymentError(null);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <p className="zk-section-label">3. Pre-Payment Cryptographic Checks (SPEC §3 A3)</p>
          <ul className="zk-checks" aria-label="Pre-checkout verification checks">
            {checks.map((item) => (
              <li
                key={item.name}
                className={`zk-check-row ${item.pass ? 'zk-check-row--pass' : 'zk-check-row--fail'}`}
              >
                <div>
                  <span className="zk-check-name">{item.name}</span>
                  <span className="zk-check-detail">{item.detail}</span>
                </div>
                <span className={`zk-check-tag ${item.pass ? 'zk-check-tag--pass' : 'zk-check-tag--fail'}`}>
                  {item.pass ? 'PASS' : 'LOCK'}
                </span>
              </li>
            ))}
          </ul>

          {verification && !verification.payEnabled && (
            <div className="zk-error-box" role="alert" data-testid="a3-lock-alert">
              <strong>
                <LockAlertIcon size={15} /> Payment Blocked by @zeckout/sdk A3 Gate
              </strong>
              <ul className="zk-error-list">
                {verification.errors.map((err) => (
                  <li key={`${err.code}-${err.message}`}>
                    [{err.code}] {err.message}
                  </li>
                ))}
              </ul>
              {strippedUaPreview && (
                <div
                  data-testid="zip316-strip-preview"
                  style={{
                    marginTop: '0.5rem',
                    paddingTop: '0.5rem',
                    borderTop: '1px solid rgba(255,255,255,0.18)',
                    fontSize: '0.76rem',
                  }}
                >
                  <strong>ZIP 316 Transparent-Receiver Sanitizer (60/60 Official Vectors):</strong>{' '}
                  Stripped typecodes{' '}
                  <code>
                    {strippedUaPreview.strippedTypecodes
                      .map((c) => `0x${c.toString(16).padStart(2, '0')}`)
                      .join(', ')}
                  </code>{' '}
                  -&gt; pure Orchard UA{' '}
                  <code>{truncateHex(strippedUaPreview.address, 16, 10)}</code> (merchant must
                  re-open order with an Orchard-only UA before A3 unlocks).
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Dual Payment Entry (NoirWallet + ZIP 321 QR/URI Fallback) */}
        <div className="zk-section">
          <p className="zk-section-label">4. Shielded ZEC Payment Rail</p>

          <div className="zk-summary-grid">
            <div className="zk-kv">
              <span>Pay (Zcash NU8 Ironwood)</span>
              <strong>{formatZecAmount(activeBundle.payload.zatoshi)}</strong>
            </div>
            <div className="zk-kv">
              <span>Receive (BSC Testnet)</span>
              <strong>{product.bscAssetLabel}</strong>
            </div>
          </div>

          <div className="zk-net-row">
            <span data-testid="noirwallet-adapter-status">
              NoirWallet Adapter <code>0.2.14</code> (
              {hasInjectedNoir
                ? `Extension${injectedNoir.version ? ` v${injectedNoir.version}` : ''} detected`
                : 'Demo testnet provider'}
              )
            </span>
            <div className="zk-net-toggle" role="group" aria-label="NoirWallet network">
              <button
                type="button"
                aria-pressed={walletNetwork === 'testnet'}
                data-testid="wallet-net-testnet"
                onClick={() => {
                  setWalletNetwork('testnet');
                  setPaymentError(null);
                }}
              >
                zcash:testnet
              </button>
              <button
                type="button"
                aria-pressed={walletNetwork === 'mainnet'}
                data-testid="wallet-net-mainnet"
                onClick={() => {
                  setWalletNetwork('mainnet');
                  setPaymentError(null);
                }}
              >
                zcash:mainnet
              </button>
            </div>
          </div>

          <button
            type="button"
            className="zk-pay-btn"
            disabled={!payEnabled || paying}
            data-testid="pay-noirwallet-btn"
            onClick={() => void handlePayWithNoirWallet()}
          >
            {payEnabled
              ? paying
                ? 'Signing Shielded Transaction…'
                : `Pay ${formatZecAmount(activeBundle.payload.zatoshi)} with NoirWallet`
              : 'Pay with NoirWallet — Hard-Locked'}
          </button>

          {isLoopbackIp && !hasInjectedNoir && (
            <p className="zk-warning" style={{ marginTop: '0.45rem' }}>
              Note: NoirWallet injects <code>window.noirwallet</code> on <code>https://</code> and{' '}
              <code>http://localhost</code>, not <code>127.0.0.1</code>.
            </p>
          )}

          {paymentError && (
            <div className="zk-error-box" role="alert" data-testid="payment-error">
              <strong>NoirWallet Adapter Rejected Request</strong>
              <span className="zk-check-detail" style={{ color: '#ffe3e1' }}>
                {paymentError}
              </span>
            </div>
          )}

          {receipt && (
            <div className="zk-receipt" data-testid="payment-receipt">
              <strong>
                {usedDemoProvider
                  ? 'SIMULATED DEMO RECEIPT — NoirZcashWalletAdapter (Demo Provider)'
                  : 'Shielded Payment Submitted via NoirZcashWalletAdapter'}
              </strong>
              <span>
                fundingSource: <code>{receipt.fundingSource}</code> · network:{' '}
                <code>{receipt.chainId}</code> · amount: <code>{receipt.amountZec} TAZ</code>
              </span>
              <span>
                {usedDemoProvider ? 'reference Day-1 testnet txid (simulated): ' : 'txid: '}
                <code>{receipt.txid}</code>
              </span>
              {capturedRpc && (
                <span>
                  memo: <code>{String(capturedRpc.memo ?? '')}</code>
                </span>
              )}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <a
              href={buildVerifyPageUrl(activeBundle.payload)}
              target="_blank"
              rel="noreferrer"
              className="zk-secondary-btn"
              data-testid="verify-external-link"
              style={{ textDecoration: 'none', textAlign: 'center', flex: '1 1 180px' }}
            >
              Verify Independently on verify.html ↗
            </a>
            <button
              type="button"
              className="zk-secondary-btn"
              data-testid="download-receipt-btn"
              style={{ flex: '1 1 180px' }}
              onClick={() => triggerReceiptDownload(activeBundle.payload)}
            >
              Save .zeckout-receipt.json
            </button>
          </div>

          <button
            type="button"
            className="zk-secondary-btn"
            disabled={!payEnabled}
            data-testid="toggle-zip321-btn"
            onClick={() => setShowQr((prev) => !prev)}
          >
            {payEnabled
              ? showQr
                ? 'Hide ZIP 321 Universal Wallet QR / URI'
                : 'Show ZIP 321 Universal Wallet QR / URI'
              : 'ZIP 321 QR / URI Locked Until A3 Passes'}
          </button>

          {payEnabled && showQr && zip321Uri && (
            <div className="zk-qr-box" data-testid="zip321-panel">
              <div className="zk-qr-frame">
                <QrSvg value={zip321Uri} />
              </div>
              <div style={{ display: 'grid', gap: '0.45rem' }}>
                <span className="zk-check-name">ZIP 321 Fallback (Any Shielded Wallet)</span>
                <div className="zk-uri-text" data-testid="zip321-uri">
                  {zip321Uri}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                  <a
                    href={zip321Uri}
                    className="zk-secondary-btn"
                    style={{ textDecoration: 'none', textAlign: 'center', flex: '1 1 130px' }}
                  >
                    Open Wallet URI
                  </a>
                  <button
                    type="button"
                    className="zk-secondary-btn"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.4rem',
                      flex: '1 1 130px',
                    }}
                    onClick={() => void handleCopyUri()}
                  >
                    <CopyIcon size={13} />
                    {copiedUri ? 'Copied ZIP 321 URI' : 'Copy ZIP 321 URI'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <p className="zk-warning">
            Single shielded note required; excess overpayment stays with the opener. Save your{' '}
            <code>.zeckout-receipt.json</code> (contains per-order UIVK + salt) before paying: if
            the merchant vanishes, run <code>seam prove</code> on an NVIDIA GPU (CUDA) or delegated
            prover to force-settle on BSC. Per SPEC G19, ZIP 321 deadline labels are hints only.
          </p>
        </div>
      </div>
    </div>
  );
}
