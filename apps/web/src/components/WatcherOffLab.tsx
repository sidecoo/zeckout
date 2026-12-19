import { useState } from 'react';
import { MEASURED_BENCHMARKS } from '../data/projectData.js';
import { LIVE_CHAIN97_FIXTURE } from '../data/liveChain97Fixture.js';
import { BoltIcon, LockAlertIcon, PowerOffIcon, ShieldCheckIcon } from './Icons.js';
import { LiveChain97Lab } from './LiveChain97Lab.js';

type WatcherMode = 'online' | 'killed';
type ContractState = 'Open' | 'Pending' | 'Settled(ReceiverReleased)' | 'Settled(PaymentProven)';

interface LabStep {
  id: string;
  actor: string;
  title: string;
  detail: string;
  call: string;
  gasNote?: string;
}

const ONLINE_STEPS: readonly LabStep[] = [
  {
    id: 'open',
    actor: 'Seller -> BSC',
    title: '1. Order Opened & Asset Escrowed',
    detail:
      'Seller locks 250 tUSDC in ZeckoutOrders with salted receiverCommitment and masked amount M. Buyer verifies UIVK before paying.',
    call: 'ZeckoutOrders.open(openNonce, asset, 250e18, payee, commitment, M, deadline, PayerEnforceable)',
    gasNote: '233,790 avg gas',
  },
  {
    id: 'pay',
    actor: 'Buyer -> Zcash NU8',
    title: '2. Shielded ZEC Payment via NoirWallet',
    detail:
      'Buyer pays 0.125 TAZ to the per-order Orchard-only UA (Ironwood pool, memo seam1:<paymentRef>). No Zcash address touches BSC.',
    call: 'NoirZcashWalletAdapter.signAndSendTransaction({ fundingSource: "shielded", amount: "0.125" })',
    gasNote: 'NU8 branch 0x42E13092',
  },
  {
    id: 'watch',
    actor: 'Seller Watcher (Online)',
    title: '3. Native Statement Check & EIP-712 Signature',
    detail:
      'Watcher scans compact block field 9 (ironwoodActions), decrypts the note with the order UIVK, checks inclusion against ZcashHeaderRelay, and signs EIP-712 Release once.',
    call: 'EIP712.sign(Release(orderId, paymentRef, validUntil)) [at-most-once]',
    gasNote: '0 GPU required',
  },
  {
    id: 'release',
    actor: 'Keeper -> BSC',
    title: '4. Instant Settlement via releaseWithSig()',
    detail:
      'Keeper submits the signed release. ZeckoutOrders verifies the EIP-712 digest and transfers 250 tUSDC straight to the fixed payee.',
    call: 'ZeckoutOrders.releaseWithSig(orderId, validUntil, sig) -> Settled(ReceiverReleased)',
    gasNote: '48,954 avg gas',
  },
];

const KILLED_STEPS: readonly LabStep[] = [
  {
    id: 'open',
    actor: 'Seller -> BSC',
    title: '1. Order Opened; Buyer Saves Per-Order UIVK Before Paying',
    detail:
      'At checkout step A3, the buyer already received and verified the order’s ZIP 316 UIVK against on-chain receiverCommitment.',
    call: 'keccak256(salt32 || receiver43) == onChain.receiverCommitment',
    gasNote: 'Verified client-side',
  },
  {
    id: 'pay',
    actor: 'Buyer -> Zcash NU8',
    title: '2. Buyer Pays Shielded ZEC — Seller Watcher Goes Offline',
    detail:
      'Buyer sends 0.125 TAZ via NoirWallet. Immediately after, the seller kills the watcher and refuses to release the escrowed BSC asset.',
    call: 'Seller Watcher: CONNECTION REFUSED · EIP-712 Release: NONE',
    gasNote: 'Adversarial stall',
  },
  {
    id: 'prove',
    actor: 'Buyer Prover -> BSC',
    title: '3. Buyer Self-Proves Using UIVK -> ZeckoutOrders.prove()',
    detail:
      'Using only the per-order UIVK (no seller cooperation), the buyer trial-decrypts the Ironwood note, generates a RISC Zero Groth16 proof, and calls prove(orderId, journal, seal). Order moves to Pending — both seller refund() and release() are now locked!',
    call: 'ZeckoutOrders.prove(orderId, journal, seal) -> RiscZeroGroth16Verifier.verify()',
    gasNote: '349,890 gas (live NU8 Chain 97)',
  },
  {
    id: 'finalize',
    actor: 'Anyone -> BSC',
    title: '4. Finality Depth / stallGrace Elapsed -> ZeckoutOrders.finalize()',
    detail:
      'Once anchor work and finality depth (or stallGrace) pass, anyone calls finalize(). Escrow transfers 250 tUSDC to the fixed payee.',
    call: 'ZeckoutOrders.finalize(orderId) -> Settled(PaymentProven)',
    gasNote: '91,475 gas (live NU8 Chain 97)',
  },
];

export function WatcherOffLab() {
  const [mode, setMode] = useState<WatcherMode>('killed');
  const [stepIndex, setStepIndex] = useState<number>(2);
  const [refundRevertMsg, setRefundRevertMsg] = useState<string | null>(null);

  const steps = mode === 'online' ? ONLINE_STEPS : KILLED_STEPS;
  const maxIndex = steps.length - 1;

  const contractState: ContractState =
    mode === 'online'
      ? stepIndex >= 3
        ? 'Settled(ReceiverReleased)'
        : 'Open'
      : stepIndex >= 3
        ? 'Settled(PaymentProven)'
        : stepIndex >= 2
          ? 'Pending'
          : 'Open';

  function switchMode(next: WatcherMode) {
    setMode(next);
    setStepIndex(next === 'killed' ? 2 : 3);
    setRefundRevertMsg(null);
  }

  function advanceStep() {
    setRefundRevertMsg(null);
    setStepIndex((prev) => (prev < maxIndex ? prev + 1 : prev));
  }

  function resetSequence() {
    setRefundRevertMsg(null);
    setStepIndex(0);
  }

  function simulateAdversarialRefund() {
    if (contractState === 'Pending') {
      setRefundRevertMsg(
        'REVERTED: ZeckoutOrders.SettlementIsPending() — Verified Groth16 proof locked the order in Pending; seller cannot steal escrowed asset via refund(). (Mutation M5 KILLED)',
      );
    } else if (contractState.startsWith('Settled')) {
      setRefundRevertMsg(
        `REVERTED: ZeckoutOrders.OrderNotOpen() — Terminal state ${contractState} is immutable; funds already delivered to fixed payee.`,
      );
    } else {
      setRefundRevertMsg(
        'REVERTED: ZeckoutOrders.ProofWindowOpen(orderId, lastProofTime) — Seller cannot refund before max(deadline, droppedAt) + proveGrace.',
      );
    }
  }

  return (
    <section id="watcher-off" className="section-obsidian" aria-labelledby="watcher-lab-heading">
      <div className="container">
        <div className="section-head">
          <div>
            <span className="section-kicker">
              Demo Priority 02 · Interactive Simulation · Watcher-Off Force-Settle Lab
            </span>
            <h2 id="watcher-lab-heading" className="section-title">
              Kill the Seller’s Server. Still Force Delivery on BSC.
            </h2>
            <p className="section-desc">
              Compare fast seller-signed EIP-712 settlement against a completely unresponsive or
              adversarial merchant. Because the buyer holds the per-order UIVK before paying, the
              buyer can self-prove payment through RISC Zero Groth16 against the BSC Zcash header
              relay.
            </p>
          </div>
          <span
            className={`badge ${mode === 'killed' ? 'badge--crimson' : 'badge--jade'}`}
            data-testid="watcher-status-badge"
          >
            {mode === 'killed' ? 'Seller Watcher: KILLED (OFFLINE)' : 'Seller Watcher: ONLINE'}
          </span>
        </div>

        <div className="lab-grid">
          {/* Control Console */}
          <div className="lab-controls">
            <div>
              <p className="zk-section-label" style={{ marginBottom: '0.6rem' }}>
                Select Seller Infrastructure State
              </p>
              <div className="mode-switch-group" role="group" aria-label="Seller watcher state">
                <button
                  type="button"
                  className="mode-switch-btn mode-switch-btn--online"
                  aria-pressed={mode === 'online'}
                  data-testid="watcher-online-btn"
                  onClick={() => switchMode('online')}
                >
                  <strong>
                    <BoltIcon size={15} /> Seller Watcher Online
                  </strong>
                  <span>Fast EIP-712 release · 48,954 avg gas · 0 GPU</span>
                </button>

                <button
                  type="button"
                  className="mode-switch-btn mode-switch-btn--killed"
                  aria-pressed={mode === 'killed'}
                  data-testid="watcher-kill-btn"
                  onClick={() => switchMode('killed')}
                >
                  <strong>
                    <PowerOffIcon size={15} /> Kill Seller Watcher
                  </strong>
                  <span>Merchant offline · Buyer Groth16 prove() -&gt; finalize()</span>
                </button>
              </div>
            </div>

            <div className="telemetry-cell">
              <span className="telemetry-cell__label">Active On-Chain Contract State</span>
              <span
                className={`telemetry-cell__value ${
                  contractState.startsWith('Settled')
                    ? 'telemetry-cell__value--jade'
                    : 'telemetry-cell__value--amber'
                }`}
                data-testid="lab-contract-state"
              >
                {contractState}
              </span>
              <span className="telemetry-cell__sub">
                {mode === 'killed'
                  ? 'Single _settle choke point enforces PaymentProven receipt'
                  : 'Single _settle choke point enforces ReceiverReleased receipt'}
              </span>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn btn--amber"
                data-testid="lab-advance-btn"
                disabled={stepIndex >= maxIndex}
                onClick={advanceStep}
              >
                {stepIndex >= maxIndex ? 'Settlement Complete' : 'Execute Next Step ->'}
              </button>
              <button
                type="button"
                className="btn btn--ghost-dark"
                data-testid="lab-run-all-btn"
                onClick={() => {
                  setRefundRevertMsg(null);
                  setStepIndex(maxIndex);
                }}
              >
                Jump to Settled
              </button>
              <button type="button" className="btn btn--ghost-dark" onClick={resetSequence}>
                Reset
              </button>
            </div>

            <div className="refund-attempt-box">
              <div>
                <strong style={{ display: 'block', fontSize: '0.84rem' }}>
                  Adversarial Merchant Test (TM A5 / Mutation M5)
                </strong>
                <span style={{ fontSize: '0.76rem', color: 'var(--obsidian-muted)' }}>
                  Test whether the seller can call <code>refund()</code> after the buyer pays.
                </span>
              </div>
              <button
                type="button"
                className="btn btn--danger"
                data-testid="simulate-refund-btn"
                onClick={simulateAdversarialRefund}
              >
                <LockAlertIcon size={15} /> Attempt Seller refund()
              </button>
            </div>

            {refundRevertMsg && (
              <div className="refund-revert-banner" role="alert" data-testid="refund-revert-msg">
                {refundRevertMsg}
              </div>
            )}

            <div className="gas-strip" aria-label="Measured BSC Testnet gas benchmarks">
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">Live NU8 prove()</span>
                <span className="telemetry-cell__value telemetry-cell__value--amber">
                  {MEASURED_BENCHMARKS.bscLiveProveGas.toLocaleString()} gas
                </span>
                <span className="telemetry-cell__sub">RISC Zero 3.1.0 · live Chain 97</span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">BLAKE2b Precompile</span>
                <span className="telemetry-cell__value">
                  {MEASURED_BENCHMARKS.bscBlake2bPrecompileGas.toLocaleString()} gas
                </span>
                <span className="telemetry-cell__sub">EIP-152 vector 5 (0x09)</span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">EIP-712 Release</span>
                <span className="telemetry-cell__value telemetry-cell__value--jade">
                  {MEASURED_BENCHMARKS.releaseWithSigAvgGas.toLocaleString()} gas
                </span>
                <span className="telemetry-cell__sub">Watcher-online fast path</span>
              </div>
            </div>
          </div>

          {/* State Machine & Execution Trace */}
          <div className="lab-stage">
            <div className="state-rail" aria-label="ZeckoutOrders state machine">
              <span className={`state-node ${stepIndex === 0 ? 'state-node--active' : 'state-node--done'}`}>
                Open
              </span>
              <span className="state-arrow">-&gt;</span>
              {mode === 'killed' ? (
                <>
                  <span
                    className={`state-node ${
                      stepIndex === 2
                        ? 'state-node--active'
                        : stepIndex > 2
                          ? 'state-node--done'
                          : ''
                    }`}
                  >
                    Pending (prove)
                  </span>
                  <span className="state-arrow">-&gt;</span>
                  <span
                    className={`state-node ${stepIndex === 3 ? 'state-node--done' : ''}`}
                  >
                    Settled(PaymentProven)
                  </span>
                </>
              ) : (
                <span
                  className={`state-node ${stepIndex === 3 ? 'state-node--done' : ''}`}
                >
                  Settled(ReceiverReleased)
                </span>
              )}
            </div>

            <ol className="timeline-steps">
              {steps.map((step, idx) => {
                const isDone = idx < stepIndex || (idx === stepIndex && idx === maxIndex);
                const isActive = idx === stepIndex && idx !== maxIndex;
                const isKilledStep = mode === 'killed' && step.id === 'pay' && idx <= stepIndex;
                return (
                  <li
                    key={`${mode}-${step.id}`}
                    className={`timeline-step ${
                      isKilledStep
                        ? 'timeline-step--blocked'
                        : isDone
                          ? 'timeline-step--complete'
                          : isActive
                            ? 'timeline-step--active'
                            : ''
                    }`}
                    style={{ opacity: idx > stepIndex ? 0.45 : 1 }}
                  >
                    <div className="timeline-step__head">
                      <span className="timeline-step__title">{step.title}</span>
                      <div style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                        <span className="badge badge--dark">{step.actor}</span>
                        {step.gasNote && (
                          <span className="badge badge--amber">{step.gasNote}</span>
                        )}
                        {isDone && (
                          <span className="badge badge--jade">
                            <ShieldCheckIcon size={12} /> Verified
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="timeline-step__detail" style={{ margin: 0 }}>
                      {step.detail}
                    </p>
                    <code className="timeline-step__code">{step.call}</code>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
        <LiveChain97Lab fixture={LIVE_CHAIN97_FIXTURE} />
      </div>
    </section>
  );
}
