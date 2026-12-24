import { useId, useState } from 'react';
import { parseZecToZatoshi } from '@zeckout/sdk';
import { LIVE_CHAIN97_FIXTURE } from '../data/liveChain97Fixture.js';
import {
  LIVE_BSC_TESTNET_CONTRACTS,
  LIVE_BSC_TESTNET_SMOKE_TXS,
  MEASURED_BENCHMARKS,
} from '../data/projectData.js';
import { fetchLiveOrderSnapshot, type LiveOrderSnapshot } from '../lib/bscLive.js';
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
  const guessInputId = useId();

  const activeMaskM = liveOrder1?.zatoshiOrMask ?? ORDER1_MASKED_M;
  const activeCommitment = liveOrder1?.receiverCommitment ?? ORDER1_RECEIVER_COMMITMENT;
  const activePayee = liveOrder1?.payee ?? ORDER1_PAYEE;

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
            <a href="#trace-order-1">Try to Trace Order #1</a>
            <a href="#live-5-layer">5-Layer Live Audit</a>
            <a href="#contracts">6/6 Contracts</a>
            <a href="./verify.html">verify.html ↗</a>
            <a href="./llms.txt">llms.txt ↗</a>
            <a
              href="https://github.com/sidecoo/zeckout"
              target="_blank"
              rel="noreferrer"
            >
              GitHub ↗
            </a>
          </nav>

          <span className="network-pill" aria-label="Active testnet networks">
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
                Verify Real NU8 Shielded ZEC Settlement on BSC in 30 Seconds.
              </h1>
              <p className="hero-lead">
                Zero wallet and zero private keys required. Probe all 5 cryptographic layers
                against live BSC Testnet (Chain 97) contracts, try to trace settled Order #1, or
                run the one-line public CLI audit below.
              </p>

              <div
                className="code-card"
                style={{ marginBottom: '1.1rem', maxWidth: '620px' }}
              >
                <div className="code-card__header">
                  <span>One-Command Public Live Audit (21/21 PASS)</span>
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
                <a href="#live-5-layer" className="btn btn--amber">
                  <ShieldCheckIcon size={15} /> Run 5 Live Chain-97 Checks
                </a>
                <a href="#trace-order-1" className="btn btn--ghost-dark">
                  Try to Trace Order #1
                </a>
                <a href="./#storefront" className="btn btn--ghost-dark">
                  Open Storefront &amp; 0-BNB Gas Funding
                </a>
              </div>
            </div>

            <aside className="hero-telemetry" aria-label="Verified live metrics">
              <div className="hero-telemetry__header">
                <span>Live verify:live &amp; Test Metrics</span>
                <span className="badge badge--jade">21/21 verify:live PASS</span>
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
                  <span className="telemetry-cell__label">Foundry + Mutations</span>
                  <span className="telemetry-cell__value">
                    {MEASURED_BENCHMARKS.foundryTotalTests}/{MEASURED_BENCHMARKS.foundryTotalTests}{' '}
                    · {MEASURED_BENCHMARKS.mutationsKilled}/{MEASURED_BENCHMARKS.mutationsTotal}
                  </span>
                  <span className="telemetry-cell__sub">
                    31 local + 5 fork · 0 Slither vulns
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
                  public BSC storage and test whether the masked ZEC amount <code>M</code> leaks
                  the payment value.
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
                <span className="stat-card__sub">
                  Uniform 64-bit mask M = (Z + R) mod 2^64
                </span>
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
                Every shielded masked order publishes only{' '}
                <code>M = (Z + R) mod 2^64</code> where{' '}
                <code>R = uint64(keccak256(salt32 || paymentRef))</code>. Try any candidate ZEC
                price below — without the off-chain 32-byte <code>salt</code>, every candidate
                produces a valid uniform 64-bit mask <code>R</code> (0 bits of price leaked on BSC).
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
                <strong>Honest privacy scope:</strong> BSC order existence, the escrowed BSC asset
                (<code>0.0001 tBNB</code> on Order #1), BSC opener/payee addresses (use a fresh
                payee address), timestamps, and the Zcash anchor block header remain public on BSC.
                The Zcash txid, payer address, shielded balance, receiver address, and masked ZEC
                amount never appear on BSC.
              </p>
            </div>
          </div>
        </section>

        {/* Live 5-Layer Attack Lab, Zero-Indexer v0.2.0 & Honest Field Comparison */}
        <section id="live-5-layer" className="section-obsidian" aria-label="Live Chain-97 5-layer audit">
          <div className="container">
            <LiveChain97Lab fixture={LIVE_CHAIN97_FIXTURE} />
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
