import { useEffect, useId, useState } from 'react';
import { parseZecToZatoshi, type Address } from '@zeckout/sdk';
import { LIVE_CHAIN97_FIXTURE } from '../data/liveChain97Fixture.js';
import {
  LIVE_BSC_TESTNET_CONTRACTS,
  LIVE_BSC_TESTNET_SMOKE_TXS,
  mainnetLightClientData,
  MEASURED_BENCHMARKS,
} from '../data/projectData.js';
import {
  BSC_MAINNET_RPCS,
  fetchLiveOrderSnapshot,
  fetchLiveRelayTip,
  type LiveOrderSnapshot,
  type LiveRelayTip,
} from '../lib/bscLive.js';
import { CopyIcon, LockAlertIcon, ShieldCheckIcon, ZeckoutMark } from '../components/Icons.js';
import { LiveChain97Lab } from '../components/LiveChain97Lab.js';

const MASK_64 = (1n << 64n) - 1n;
const ORDER1_MASKED_M = 12259966637501236319n;
const ORDER1_RECEIVER_COMMITMENT =
  '0x8f97ff56096072a9eda55f4cdfee6b3f03c0c0e53b9b4f370aab967f49c8a5c1';
const ORDER1_PAYEE = '0x222200000000000000000000000000000000b07e';
const VERIFY_LIVE_CMD = 'npm install && npm run build && npm run verify:live';

const STATUS_NAMES = ['None', 'Open', 'Pending', 'Settled', 'Refunded'] as const;
const KIND_NAMES = ['None', 'ReceiverReleased', 'PaymentProven'] as const;

interface ReplayStep {
  secondMark: number;
  title: string;
  chain: string;
  summary: string;
  bscObserverView: string;
  txHash?: string;
  txLabel?: string;
}

const ORDER1_REPLAY_STEPS: readonly ReplayStep[] = [
  {
    secondMark: 0,
    title: '1. Merchant Locks BSC Payout (ProofOnly)',
    chain: 'BSC Testnet (Chain 97)',
    summary:
      'Merchant opens Order #1 in ZeckoutOrders, escrowing 0.0001 tBNB with only a salted receiver hash and uniform 64-bit masked ZEC field M = 12259966637501236319.',
    bscObserverView: 'Public: 0.0001 tBNB escrow, payee 0x2222…b07e, hash & mask M. Hidden: ZEC address & ZEC price.',
    txHash: '0xeb75756c2d3e2d6ebb9c1893fedc21f3fb8c92e09a0c57b3efcc05fcb0ddf495',
    txLabel: 'open() tx 0xeb75…f495',
  },
  {
    secondMark: 3,
    title: '2. Buyer Pays Shielded ZEC (NU8 Ironwood)',
    chain: 'Zcash NU8 Testnet (#4,762,302)',
    summary:
      'Buyer pays 0.003 TAZ directly to a fresh per-order Orchard-only Unified Address (zero transparent t-address, zero bridge, zero custodian).',
    bscObserverView: 'Public on BSC: 0 bytes. Zcash sender, shielded note, recipient, and txid stay off BSC.',
  },
  {
    secondMark: 6,
    title: '3. 18 Real NU8 Equihash Headers Verified on BSC',
    chain: 'BSC Chain 97 · BLAKE2b (0x09)',
    summary:
      'ZcashHeaderRelay verifies 18 consecutive Zcash NU8 Equihash (200,9) headers (#4,762,291..#4,762,308) on-chain with ZIP-218 difficulty adjustment (chainWork 2,467,727).',
    bscObserverView: 'Public: Zcash PoW chain headers & commitments only. Zero link to any single payment.',
    txHash: '0x7b25351265b1661f4db2b1fb78daef64dc02d5d60615887107bd807dff25e33d',
    txLabel: 'submitHeaders() tx 0x7b25…e33d',
  },
  {
    secondMark: 9,
    title: '4. RISC Zero 3.1.0 Groth16 Proof Locks Escrow',
    chain: 'BSC Chain 97 · 349,890 gas',
    summary:
      'ZeckoutOrders.prove() verifies the real NU8 Groth16 seal (selector 0xe71e6620) against ZcashMaskedPaymentVerifier and moves Order #1 to Pending — blocking seller refund().',
    bscObserverView: 'Public: valid Groth16 proof + anchor #4,762,303 + mask M. Hidden: Zcash txid, OCK, sender, note.',
    txHash: '0xb52eb21328f447a144c0e0d45bb2223189a13ebb62e93e554ab660402687bccf',
    txLabel: 'prove() tx 0xb52e…bccf',
  },
  {
    secondMark: 12,
    title: '5. Trustless Finalization & BNB Delivery',
    chain: 'BSC Chain 97 · 91,475 gas',
    summary:
      'After anchor finality, anyone calls finalize(): Order #1 transitions to Settled(PaymentProven) and delivers 0.0001 tBNB directly to payee 0x2222…b07e.',
    bscObserverView: 'Settlement complete without bridge, custodian, or seller cooperation.',
    txHash: '0x51988c39d77da45701b41594048e092b038bbc700c479fd2b6ed6614c6d2d2a7',
    txLabel: 'finalize() tx 0x5198…d2a7',
  },
] as const;

interface GuessAnalysis {
  zecInput: string;
  zatoshi: bigint;
  impliedMaskR: bigint;
  impliedMaskHex: string;
}

export function JudgesPage() {
  const [liveOrder1, setLiveOrder1] = useState<LiveOrderSnapshot | null>(null);
  const [loadingOrder1, setLoadingOrder1] = useState(false);
  const [order1Error, setOrder1Error] = useState<string | null>(null);
  const [runAllNonce, setRunAllNonce] = useState(0);
  const [runningAll, setRunningAll] = useState(false);
  const [runAllStatus, setRunAllStatus] = useState<string | null>(null);
  const [mainnetTip, setMainnetTip] = useState<LiveRelayTip | null>(null);
  const [mainnetTipError, setMainnetTipError] = useState<string | null>(null);
  const [loadingMainnetTip, setLoadingMainnetTip] = useState(false);

  // 15-second Order #1 step-by-step replay (5 steps x 3s = 15s)
  const [replayStepIndex, setReplayStepIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);

  const [guessZec, setGuessZec] = useState('0.003');
  const [guessError, setGuessError] = useState<string | null>(null);
  const [guessResult, setGuessResult] = useState<GuessAnalysis>(() => {
    const z = 300_000n;
    const r = (ORDER1_MASKED_M - z) & MASK_64;
    return {
      zecInput: '0.003',
      zatoshi: z,
      impliedMaskR: r,
      impliedMaskHex: '0x' + r.toString(16).padStart(16, '0'),
    };
  });
  const [copiedCmd, setCopiedCmd] = useState(false);
  const contractsCaptionId = useId();
  const mainnetCaptionId = useId();
  const guessInputId = useId();

  useEffect(() => {
    if (!replayPlaying) return;
    if (replayStepIndex >= ORDER1_REPLAY_STEPS.length - 1) {
      setReplayPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setReplayStepIndex((prev) => Math.min(prev + 1, ORDER1_REPLAY_STEPS.length - 1));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [replayPlaying, replayStepIndex]);

  const activeMaskM = liveOrder1?.zatoshiOrMask ?? ORDER1_MASKED_M;
  const activeCommitment = liveOrder1?.receiverCommitment ?? ORDER1_RECEIVER_COMMITMENT;
  const activePayee = liveOrder1?.payee ?? ORDER1_PAYEE;
  const activeReplayStep = ORDER1_REPLAY_STEPS[replayStepIndex]!;

  async function inspectLiveOrder1() {
    setLoadingOrder1(true);
    setOrder1Error(null);
    try {
      const snap = await fetchLiveOrderSnapshot(
        LIVE_CHAIN97_FIXTURE.ordersAddress,
        LIVE_CHAIN97_FIXTURE.settledOrderId,
      );
      setLiveOrder1(snap);
    } catch (err) {
      setOrder1Error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingOrder1(false);
    }
  }

  async function inspectMainnetRelay() {
    const addr = mainnetLightClientData.contracts?.ZcashHeaderRelay.address;
    if (!addr) return;
    setLoadingMainnetTip(true);
    setMainnetTipError(null);
    try {
      const tip = await fetchLiveRelayTip(addr as Address, BSC_MAINNET_RPCS);
      setMainnetTip(tip);
    } catch (err) {
      setMainnetTipError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMainnetTip(false);
    }
  }

  async function handleRunAllLiveChecks() {
    setRunningAll(true);
    setRunAllStatus(null);
    setRunAllNonce((n) => n + 1);
    const jobs: Promise<void>[] = [inspectLiveOrder1()];
    if (mainnetLightClientData.deployed && mainnetLightClientData.contracts?.ZcashHeaderRelay.address) {
      jobs.push(inspectMainnetRelay());
    }
    await Promise.allSettled(jobs);
  }

  function handleRunAllComplete(summary: { probesPassed: number; probesTotal: number; zeroIndexerOk: boolean }) {
    setRunningAll(false);
    setRunAllStatus(
      `Live check sweep finished: Chain-97 5-layer lab (${summary.probesPassed}/${summary.probesTotal} triggered) · Zero-Indexer v0.2.0 consensus ${
        summary.zeroIndexerOk ? 'PASS' : 'check details below'
      }${mainnetLightClientData.deployed ? ' · Chain-56 Mainnet Relay checked' : ''}.`,
    );
  }

  function startReplay() {
    setReplayStepIndex(0);
    setReplayPlaying(true);
  }

  function runGuessCheck(rawInput: string) {
    setGuessZec(rawInput);
    setGuessError(null);
    try {
      const zatoshi = parseZecToZatoshi(rawInput.trim());
      const impliedMaskR = (activeMaskM - zatoshi) & MASK_64;
      setGuessResult({
        zecInput: rawInput.trim(),
        zatoshi,
        impliedMaskR,
        impliedMaskHex: '0x' + impliedMaskR.toString(16).padStart(16, '0'),
      });
    } catch (err) {
      setGuessError(err instanceof Error ? err.message : 'Enter a valid positive ZEC amount');
    }
  }

  async function handleCopyVerifyCmd() {
    try {
      await navigator.clipboard?.writeText(VERIFY_LIVE_CMD);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(false);
    }
  }

  return (
    <div>
      <header className="site-header">
        <div className="container site-header__bar">
          <a href="./" className="brand-lockup">
            <ZeckoutMark size={30} />
            <div>
              <span className="brand-name">Zeckout</span>
              <span className="brand-sub">30-Second Judge Desk</span>
            </div>
          </a>

          <nav className="primary-nav" aria-label="Judge navigation">
            <a href="./">Storefront</a>
            <a href="#order1-replay">15s Replay</a>
            <a href="#mainnet-lightclient">Chain-56 Relay</a>
            <a href="#trace-order-1">Trace Order #1</a>
            <a href="#live-5-layer">5-Layer Audit</a>
            <a href="./verify.html">verify.html ↗</a>
            <a href="./llms.txt">llms.txt ↗</a>
          </nav>

          <span className="network-pill" aria-label="Active networks">
            <span className="network-pill__dot" />
            BSC 97 · Zcash NU8 {MEASURED_BENCHMARKS.nu8BranchId}
          </span>
        </div>
      </header>

      <main>
        {/* Top Judge Summary Band */}
        <section className="hero-band" aria-labelledby="judges-heading">
          <div className="container hero-grid">
            <div>
              <span className="eyebrow">
                Zero-Wallet Judge Verification Desk · Shielded Labs × NoirWallet Track
              </span>
              <h1 id="judges-heading" className="hero-title">
                Verify Shielded ZEC Settlement on BSC in 30 Seconds.
              </h1>
              <p className="hero-lead">
                Zero wallet and zero private keys required. Run all live RPC probes in one click,
                step through Order #1’s 15-second on-chain replay, or run the public CLI audit
                below.
              </p>

              <div className="code-card" style={{ marginBottom: '1.1rem', maxWidth: '620px' }}>
                <div className="code-card__header">
                  <span>One-Command Public Live Audit (28/28 PASS)</span>
                  <button
                    type="button"
                    className="btn btn--ghost-dark"
                    style={{ padding: '0.28rem 0.65rem', fontSize: '0.74rem' }}
                    onClick={() => void handleCopyVerifyCmd()}
                  >
                    <CopyIcon size={13} /> {copiedCmd ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre style={{ padding: '0.75rem 1rem' }} data-testid="judge-verify-cmd">
                  <code>{VERIFY_LIVE_CMD}</code>
                </pre>
              </div>

              <div className="hero-actions">
                <button
                  type="button"
                  className="btn btn--amber"
                  data-testid="judge-run-all-btn"
                  disabled={runningAll}
                  onClick={() => void handleRunAllLiveChecks()}
                >
                  <ShieldCheckIcon size={15} />{' '}
                  {runningAll ? 'Running All Live Checks…' : 'Run All Live Checks (1-Click)'}
                </button>
                <a href="#order1-replay" className="btn btn--ghost-dark" onClick={startReplay}>
                  Play 15s Order #1 Replay
                </a>
                <a href="./verify.html" className="btn btn--ghost-dark">
                  Selective UIVK Audit Export ↗
                </a>
              </div>

              {runAllStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="judge-run-all-status"
                  style={{
                    marginTop: '0.85rem',
                    padding: '0.6rem 0.85rem',
                    borderRadius: '6px',
                    fontSize: '0.8rem',
                    background: 'rgba(16, 185, 129, 0.14)',
                    border: '1px solid rgba(16, 185, 129, 0.45)',
                    color: 'var(--obsidian-ink)',
                  }}
                >
                  {runAllStatus}
                </div>
              )}
            </div>

            <aside className="hero-telemetry" aria-label="Verified live metrics">
              <div className="hero-telemetry__header">
                <span>Live verify:live &amp; Test Metrics</span>
                <span className="badge badge--jade">28/28 verify:live PASS</span>
              </div>
              <div className="telemetry-grid">
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">Chain-97 Sourcify &amp; PoW</span>
                  <span className="telemetry-cell__value telemetry-cell__value--jade">
                    6/6 · 18 NU8 blocks
                  </span>
                  <span className="telemetry-cell__sub">
                    Tip #4,762,308 · chainWork 2,467,727
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">Live NU8 Groth16 prove()</span>
                  <span className="telemetry-cell__value telemetry-cell__value--amber">
                    {MEASURED_BENCHMARKS.bscLiveProveGas.toLocaleString()} gas
                  </span>
                  <span className="telemetry-cell__sub">
                    RISC Zero 3.1.0 (0xe71e6620) · ownerless
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">NoirWallet v2.3.1 E2E</span>
                  <span className="telemetry-cell__value telemetry-cell__value--jade">
                    Live Broadcast Settled
                  </span>
                  <span className="telemetry-cell__sub">
                    Order #4: #4,785,097 (v6 NU8) → Settled · seam verify-witness ok
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">v3 zkVM Speedup (RTX 3060 Ti)</span>
                  <span className="telemetry-cell__value telemetry-cell__value--amber">
                    {MEASURED_BENCHMARKS.zkvmV3Speedup} (6.02 min)
                  </span>
                  <span className="telemetry-cell__sub">
                    pasta_curves 0.6.4 · identical ABI journal
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        {/* 15-Second Order #1 Step-by-Step Replay */}
        <section
          id="order1-replay"
          className="section-obsidian"
          aria-labelledby="replay-heading"
          data-testid="order1-replay-section"
        >
          <div className="container">
            <div className="section-head">
              <div>
                <span className="section-kicker">
                  15-Second Guided Walkthrough · Real BSC Testnet (Chain 97) + Zcash NU8 Order #1
                </span>
                <h2 id="replay-heading" className="section-title">
                  Order #1 Settlement Replay (Open → Shielded ZEC → Equihash → Groth16 → Paid)
                </h2>
                <p className="section-desc">
                  Every step below maps 1-to-1 to a real, immutable transaction on BSC Testnet and
                  Zcash NU8. Watch the 15-second sequence or click any milestone to inspect the
                  exact BscScan link and BSC observer view.
                </p>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn--amber"
                  data-testid="replay-play-btn"
                  onClick={() => {
                    if (replayPlaying) {
                      setReplayPlaying(false);
                    } else if (replayStepIndex >= ORDER1_REPLAY_STEPS.length - 1) {
                      startReplay();
                    } else {
                      setReplayPlaying(true);
                    }
                  }}
                >
                  {replayPlaying
                    ? 'Pause Replay'
                    : replayStepIndex >= ORDER1_REPLAY_STEPS.length - 1
                      ? 'Replay 15s Walkthrough'
                      : 'Play 15s Replay'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost-dark"
                  data-testid="replay-reset-btn"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayStepIndex(0);
                  }}
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="lab-controls" style={{ gap: '0.9rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <label htmlFor="replay-progress" className="mono" style={{ fontSize: '0.78rem' }}>
                  Step {replayStepIndex + 1} / {ORDER1_REPLAY_STEPS.length} ({activeReplayStep.secondMark}s / 15s)
                </label>
                <progress
                  id="replay-progress"
                  value={replayStepIndex + 1}
                  max={ORDER1_REPLAY_STEPS.length}
                  style={{ flex: '1 1 220px', height: '10px', accentColor: 'var(--zcash-amber)' }}
                />
              </div>

              <ol
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                  gap: '0.5rem',
                  listStyle: 'none',
                  margin: 0,
                  padding: 0,
                }}
              >
                {ORDER1_REPLAY_STEPS.map((step, idx) => {
                  const isActive = idx === replayStepIndex;
                  const isDone = idx < replayStepIndex;
                  return (
                    <li key={step.title}>
                      <button
                        type="button"
                        className="btn btn--ghost-dark"
                        aria-current={isActive ? 'step' : undefined}
                        data-testid={`replay-step-btn-${idx}`}
                        onClick={() => {
                          setReplayPlaying(false);
                          setReplayStepIndex(idx);
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          display: 'grid',
                          gap: '0.15rem',
                          padding: '0.55rem 0.7rem',
                          borderColor: isActive
                            ? 'var(--zcash-amber)'
                            : isDone
                              ? 'rgba(16, 185, 129, 0.55)'
                              : undefined,
                          background: isActive ? 'rgba(244, 183, 40, 0.12)' : undefined,
                        }}
                      >
                        <span className="mono" style={{ fontSize: '0.7rem', opacity: 0.8 }}>
                          T+{step.secondMark}s · {isDone ? 'VERIFIED' : isActive ? 'ACTIVE' : 'STEP'}
                        </span>
                        <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{step.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>

              <div
                className="telemetry-cell"
                data-testid="replay-active-card"
                style={{
                  borderColor: 'rgba(244, 183, 40, 0.45)',
                  display: 'grid',
                  gap: '0.45rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    alignItems: 'center',
                  }}
                >
                  <strong style={{ fontSize: '0.96rem' }}>{activeReplayStep.title}</strong>
                  <span className="badge badge--amber">{activeReplayStep.chain}</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--obsidian-ink)' }}>
                  {activeReplayStep.summary}
                </p>
                <div
                  className="mono"
                  style={{
                    fontSize: '0.76rem',
                    padding: '0.45rem 0.65rem',
                    borderRadius: '4px',
                    background: 'rgba(16, 185, 129, 0.1)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                  }}
                >
                  <strong>BSC Observer View:</strong> {activeReplayStep.bscObserverView}
                </div>
                {activeReplayStep.txHash && (
                  <div style={{ fontSize: '0.78rem' }}>
                    Live Proof Link:{' '}
                    <a
                      href={`https://testnet.bscscan.com/tx/${activeReplayStep.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: 'var(--zcash-amber-bright)' }}
                    >
                      <code>{activeReplayStep.txLabel ?? activeReplayStep.txHash}</code> ↗
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Zero-Custody BSC Mainnet (Chain 56) Zcash NU8 Light Client Slot */}
        <section
          id="mainnet-lightclient"
          className="section-obsidian"
          aria-labelledby="mainnet-lc-heading"
          data-testid="mainnet-lightclient-panel"
        >
          <div className="container">
            <div className="section-head">
              <div>
                <span className="section-kicker">
                  Zero-Custody BSC Mainnet (Chain 56) · Read-Only Zcash Mainnet NU8 Equihash Light Client
                </span>
                <h2 id="mainnet-lc-heading" className="section-title">
                  {mainnetLightClientData.deployed
                    ? 'Live on BSC Mainnet (Chain 56): Real Zcash Mainnet NU8 PoW Headers'
                    : 'Zero-Custody BSC Mainnet (Chain 56) Light Client — Fork Dry-Run Verified'}
                </h2>
                <p className="section-desc">
                  Deploys only read-only PoW verification contracts (<code>ZcashEquihash</code> +{' '}
                  <code>ZcashHeaderRelay</code> configured for <code>ZCASH_MAINNET</code>, zero user
                  funds held). Escrow (<code>ZeckoutOrders</code>) intentionally remains on Chain 97
                  until externally audited.
                </p>
              </div>
              {mainnetLightClientData.deployed ? (
                <button
                  type="button"
                  className="btn btn--amber"
                  data-testid="read-mainnet-relay-btn"
                  disabled={loadingMainnetTip}
                  onClick={() => void inspectMainnetRelay()}
                >
                  {loadingMainnetTip ? 'Reading Chain 56…' : 'Read Live Chain-56 Tip'}
                </button>
              ) : (
                <span className="badge badge--amber">
                  Anvil Chain-56 Fork Verified · Awaiting Mainnet Broadcast
                </span>
              )}
            </div>

            {mainnetTipError && (
              <div className="refund-revert-banner" role="alert" style={{ marginBottom: '0.9rem' }}>
                BSC Mainnet RPC error: {mainnetTipError}
              </div>
            )}

            {mainnetLightClientData.deployed && mainnetLightClientData.contracts ? (
              <div className="lab-controls" style={{ gap: '0.9rem' }}>
                <div className="scorecard-grid">
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">Chain-56 ZcashHeaderRelay</span>
                    <a
                      href={mainnetLightClientData.contracts.ZcashHeaderRelay.bscscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: 'var(--zcash-amber-bright)', fontSize: '0.78rem', wordBreak: 'break-all' }}
                    >
                      <code>{mainnetLightClientData.contracts.ZcashHeaderRelay.address}</code> ↗
                    </a>
                    <span className="telemetry-cell__sub">
                      <a
                        href={mainnetLightClientData.contracts.ZcashHeaderRelay.sourcifyUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'var(--jade-bright, #6ee7b7)' }}
                      >
                        Sourcify Chain-56 ↗
                      </a>
                    </span>
                  </div>
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">Verified Zcash Mainnet NU8 Tip</span>
                    <span className="telemetry-cell__value telemetry-cell__value--jade">
                      #{mainnetTip ? mainnetTip.height.toString() : mainnetLightClientData.verifiedTip?.height.toLocaleString()}
                    </span>
                    <span className="telemetry-cell__sub">
                      chainWork {mainnetTip ? mainnetTip.chainWork.toString() : mainnetLightClientData.verifiedTip?.chainWork}
                      {mainnetTip ? ` · live RPC (${mainnetTip.latencyMs}ms)` : ''}
                    </span>
                  </div>
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">submitHeaders() Mainnet Tx</span>
                    {mainnetLightClientData.submitHeadersTx && (
                      <a
                        href={mainnetLightClientData.submitHeadersTx.bscscanUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'var(--zcash-amber-bright)', fontSize: '0.76rem', wordBreak: 'break-all' }}
                      >
                        <code>{mainnetLightClientData.submitHeadersTx.txHash}</code> ↗
                      </a>
                    )}
                    <span className="telemetry-cell__sub">
                      Total cost: {mainnetLightClientData.totalCostBnb} BNB ({mainnetLightClientData.totalGasUsed} gas)
                    </span>
                  </div>
                </div>

                {mainnetLightClientData.verifiedHeaders.length > 0 && (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby={mainnetCaptionId}
                    className="table-wrapper"
                  >
                    <table className="data-table">
                      <caption id={mainnetCaptionId}>
                        Real Zcash Mainnet NU8 Equihash (200,9) headers verified live on BSC Mainnet (Chain 56)
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">ZEC Height</th>
                          <th scope="col">Block Hash (Display)</th>
                          <th scope="col">nBits</th>
                          <th scope="col">ZIP-244 blockCommitments</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mainnetLightClientData.verifiedHeaders.map((hdr) => (
                          <tr key={hdr.height}>
                            <th scope="row" className="mono">
                              #{hdr.height.toLocaleString()}
                            </th>
                            <td data-label="Block Hash" className="mono" style={{ fontSize: '0.74rem' }}>
                              {hdr.hashDisplay.slice(0, 22)}…
                            </td>
                            <td data-label="nBits" className="mono">
                              {hdr.bitsHex}
                            </td>
                            <td data-label="blockCommitments" className="mono" style={{ fontSize: '0.74rem' }}>
                              {hdr.blockCommitments.slice(0, 20)}…
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              mainnetLightClientData.dryRunSummary && (
                <div className="scorecard-grid">
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">Fork Dry-Run Verified ZEC Mainnet Range</span>
                    <span className="telemetry-cell__value telemetry-cell__value--amber">
                      #{mainnetLightClientData.dryRunSummary.checkpointHeight.toLocaleString()} → #
                      {mainnetLightClientData.dryRunSummary.verifiedTipHeight.toLocaleString()}
                    </span>
                    <span className="telemetry-cell__sub">
                      {mainnetLightClientData.dryRunSummary.headersCount} consecutive real Zcash
                      Mainnet NU8 headers · chainWork {mainnetLightClientData.dryRunSummary.chainWork}
                    </span>
                  </div>
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">Measured Chain-56 Gas &amp; Cost</span>
                    <span className="telemetry-cell__value telemetry-cell__value--jade">
                      {mainnetLightClientData.dryRunSummary.estimatedCostBnb} BNB
                    </span>
                    <span className="telemetry-cell__sub">
                      {Number(mainnetLightClientData.dryRunSummary.totalGas).toLocaleString()} gas @{' '}
                      {mainnetLightClientData.dryRunSummary.gasPriceGwei} gwei (0x09 BLAKE2b tamper
                      reverts {mainnetLightClientData.dryRunSummary.tamperRevertSelector})
                    </span>
                  </div>
                  <div className="telemetry-cell">
                    <span className="telemetry-cell__label">Custody &amp; Audit Guarantee</span>
                    <span className="telemetry-cell__value">$0 User Funds</span>
                    <span className="telemetry-cell__sub">
                      Read-only PoW light client only · evidence/mainnet-lightclient.json updates
                      automatically on broadcast
                    </span>
                  </div>
                </div>
              )
            )}
          </div>
        </section>

        {/* Interactive "Try to Trace Order #1" Privacy Check */}
        <section
          id="trace-order-1"
          className="section-plaster"
          aria-labelledby="trace-heading"
          data-testid="try-to-trace-section"
        >
          <div className="container">
            <div className="section-head">
              <div>
                <span className="section-kicker">
                  Interactive Privacy Check · Live Chain-97 Settled Order #1
                </span>
                <h2 id="trace-heading" className="section-title">
                  Try to Trace Order #1: What Can a BSC Observer Learn?
                </h2>
                <p className="section-desc">
                  Order #1 (<code>{LIVE_CHAIN97_FIXTURE.settledOrderId.slice(0, 14)}…</code>)
                  settled trustlessly on Chain 97 via a real Zcash NU8 Ironwood payment and RISC
                  Zero 3.1.0 Groth16 proof (<code>Settled(PaymentProven)</code>). Inspect the exact
                  public BSC storage and test whether the masked ZEC amount <code>M</code> reveals
                  the ZEC amount without the off-chain salt.
                </p>
              </div>
              <button
                type="button"
                className="btn btn--obsidian"
                data-testid="fetch-order1-live-btn"
                disabled={loadingOrder1}
                onClick={() => void inspectLiveOrder1()}
              >
                {loadingOrder1 ? 'Reading Chain 97…' : 'Fetch Order #1 Live from BSC RPC'}
              </button>
            </div>

            {order1Error && (
              <div className="refund-revert-banner" role="alert" style={{ marginBottom: '1rem' }}>
                RPC error: {order1Error}
              </div>
            )}

            <div className="stat-grid-4" style={{ marginBottom: '1.25rem' }}>
              <div className="stat-card">
                <span className="stat-card__label">Zcash txid on BSC</span>
                <span className="stat-card__number" style={{ color: 'var(--jade)' }}>
                  NONE (0 B)
                </span>
                <span className="stat-card__sub">
                  Zero Zcash transaction IDs ever written to BSC calldata or storage
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-card__label">Zcash Receiver on BSC</span>
                <span className="stat-card__number" style={{ color: 'var(--jade)' }}>
                  HASH ONLY
                </span>
                <span className="stat-card__sub mono" style={{ fontSize: '0.73rem' }}>
                  {activeCommitment.slice(0, 18)}… (keccak256(salt||receiver43))
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-card__label">On-Chain ZEC Field (M)</span>
                <span
                  className="stat-card__number"
                  style={{ fontSize: '1.15rem', wordBreak: 'break-all' }}
                  data-testid="order1-masked-value"
                >
                  {activeMaskM.toString()}
                </span>
                <span className="stat-card__sub">Uniform 64-bit mask M = (Z + R) mod 2^64</span>
              </div>
              <div className="stat-card">
                <span className="stat-card__label">Bridge / 1Click Status Page</span>
                <span className="stat-card__number" style={{ color: 'var(--jade)' }}>
                  NONE
                </span>
                <span className="stat-card__sub">
                  {liveOrder1
                    ? `Live: ${STATUS_NAMES[liveOrder1.status]}(${KIND_NAMES[liveOrder1.settlementKind]}) · ${liveOrder1.latencyMs}ms`
                    : `Direct ownerless payout -> ${activePayee.slice(0, 10)}…`}
                </span>
              </div>
            </div>

            {/* Interactive Masked Amount Guess Challenge */}
            <div className="chart-panel" data-testid="masked-guess-lab">
              <h3>Interactive Challenge: Guess the ZEC Amount from On-Chain M</h3>
              <p>
                Every shielded masked order publishes only <code>M = (Z + R) mod 2^64</code> where{' '}
                <code>R = uint64(keccak256(salt32 || paymentRef))</code>. Try any candidate ZEC
                price below — without the off-chain 32-byte <code>salt</code>, every candidate
                produces a valid uniform 64-bit mask <code>R</code> (the ZEC amount field{' '}
                <code>M</code> reveals nothing without the salt; note that the escrowed BSC
                settlement asset and amount remain public on BSC).
              </p>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.6rem',
                  alignItems: 'center',
                  marginBottom: '0.9rem',
                }}
              >
                <label htmlFor={guessInputId} className="mono" style={{ fontSize: '0.82rem' }}>
                  Candidate ZEC amount:
                </label>
                <input
                  id={guessInputId}
                  type="text"
                  value={guessZec}
                  onChange={(e) => runGuessCheck(e.target.value)}
                  data-testid="trace-guess-input"
                  style={{
                    padding: '0.45rem 0.7rem',
                    borderRadius: '4px',
                    border: '1px solid var(--plaster-border-strong)',
                    fontFamily: 'var(--font-mono)',
                    width: '140px',
                  }}
                />
                {(['0.003', '0.125', '1', '42.5'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="chip-btn"
                    aria-pressed={guessZec === preset}
                    data-testid={`trace-preset-${preset}`}
                    onClick={() => runGuessCheck(preset)}
                  >
                    Try {preset} TAZ
                  </button>
                ))}
              </div>

              {guessError ? (
                <div style={{ color: 'var(--crimson)', fontSize: '0.84rem' }}>{guessError}</div>
              ) : (
                <div
                  data-testid="trace-guess-output"
                  style={{
                    padding: '0.85rem 1rem',
                    borderRadius: '6px',
                    background: 'var(--plaster-bg)',
                    border: '1px solid var(--plaster-border)',
                    fontSize: '0.84rem',
                  }}
                >
                  <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
                    <LockAlertIcon size={14} /> Indistinguishable Without Salt — Candidate{' '}
                    <code>{guessResult.zecInput} TAZ</code> ({guessResult.zatoshi.toString()} zat)
                    is 100% consistent with on-chain <code>M = {activeMaskM.toString()}</code>
                  </strong>
                  <div className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                    Implied R = (M − Z) mod 2^64 = {guessResult.impliedMaskR.toString()} (
                    {guessResult.impliedMaskHex}) · Check: (Z + R) mod 2^64 =={' '}
                    {((guessResult.zatoshi + guessResult.impliedMaskR) & MASK_64).toString()}
                  </div>
                </div>
              )}

              <p style={{ marginTop: '0.85rem', marginBottom: 0, fontSize: '0.8rem' }}>
                <strong>Honest privacy scope:</strong> Shielded ZEC sender, note, and recipient stay
                hidden on Zcash; BSC order existence, the escrowed BSC settlement asset and amount (
                <code>0.0001 tBNB</code> on Order #1), BSC opener/payee addresses (use a fresh payee
                address), timestamps, and the Zcash anchor block header remain public on BSC.
              </p>
            </div>
          </div>
        </section>

        {/* Live 5-Layer Attack Lab, Zero-Indexer v0.2.0 & Honest Field Comparison */}
        <section
          id="live-5-layer"
          className="section-obsidian"
          aria-label="Live Chain-97 5-layer audit"
        >
          <div className="container">
            <LiveChain97Lab
              fixture={LIVE_CHAIN97_FIXTURE}
              externalRunAllNonce={runAllNonce}
              onExternalRunAllComplete={handleRunAllComplete}
            />
          </div>
        </section>

        {/* 6/6 Sourcify-Verified Contracts & Live Smoke Trail */}
        <section id="contracts" className="section-obsidian" aria-labelledby="contracts-heading">
          <div className="container">
            <div className="section-head">
              <div>
                <span className="section-kicker">BSC Testnet (Chain 97) · 6/6 Sourcify Verified</span>
                <h2 id="contracts-heading" className="section-title">
                  Deployed Contracts &amp; Live NU8 Settlement Trail
                </h2>
              </div>
              <a href="./llms.txt" className="btn btn--ghost-dark">
                Open Plain-Text /llms.txt ↗
              </a>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={contractsCaptionId}
              className="table-wrapper"
            >
              <table className="data-table">
                <caption id={contractsCaptionId}>
                  Live BSC Testnet (Chain 97) contract addresses and Sourcify status
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Contract</th>
                    <th scope="col">Address (Chain 97)</th>
                    <th scope="col">Sourcify</th>
                    <th scope="col">Role</th>
                  </tr>
                </thead>
                <tbody>
                  {LIVE_BSC_TESTNET_CONTRACTS.map((item) => (
                    <tr key={item.address}>
                      <th scope="row">
                        <span className="mono">{item.name}</span>
                      </th>
                      <td data-label="Address">
                        <a
                          href={`https://testnet.bscscan.com/address/${item.address}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: 'var(--zcash-amber-bright)' }}
                        >
                          <code style={{ fontSize: '0.75rem' }}>{item.address}</code>
                        </a>
                      </td>
                      <td data-label="Sourcify">
                        {item.sourcifyUrl ? (
                          <a
                            href={item.sourcifyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="badge badge--jade"
                            style={{ textDecoration: 'none' }}
                          >
                            {item.verification} ↗
                          </a>
                        ) : (
                          <span className="badge badge--amber">{item.verification}</span>
                        )}
                      </td>
                      <td data-label="Role">{item.role}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="scorecard-grid" style={{ marginTop: '1rem' }}>
              {LIVE_BSC_TESTNET_SMOKE_TXS.map((tx) => (
                <div key={tx.txHash} className="telemetry-cell">
                  <span className="telemetry-cell__label">{tx.label}</span>
                  <a
                    href={`https://testnet.bscscan.com/tx/${tx.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'block',
                      marginTop: '0.25rem',
                      color: 'var(--zcash-amber-bright)',
                    }}
                  >
                    <code className="mono" style={{ fontSize: '0.73rem', wordBreak: 'break-all' }}>
                      {tx.txHash}
                    </code>
                  </a>
                  <span className="telemetry-cell__sub">{tx.detail}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
