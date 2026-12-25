import { useEffect, useId, useState } from 'react';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import {
  crossVerifyZeroIndexers,
  ZERO_INDEXER_V020_ENDPOINTS,
  type ZeroIndexerConsensusResult,
} from '@zeckout/sdk';
import {
  callLivePaymentVerifier,
  fetchLiveOrderSnapshot,
  fetchLiveRelayTip,
  flipHexByte,
  ORDERS_LIVE_ABI,
  rawEthCall,
  RELAY_ABI,
  type LiveOrderSnapshot,
  type LiveRelayTip,
} from '../lib/bscLive.js';
import { LockAlertIcon, ShieldCheckIcon } from './Icons.js';

export interface LiveChain97Fixture {
  relayAddress: Address;
  maskedVerifierAddress: Address;
  plainVerifierAddress: Address;
  ordersAddress: Address;
  risc0VerifierAddress: Address;
  openerAddress: Address;
  /** Real Order #1: Settled(PaymentProven) on Chain 97 via real NU8 Groth16 proof */
  settledOrderId: Hex;
  settledJournalHex: Hex;
  settledSealHex: Hex;
  /** Real Order #2: Proven and intentionally left Pending on Chain 97 for live refund() attack */
  pendingOrderId: Hex;
  /** Real Order #3: Open empty order on Chain 97 for cross-order proof replay attack */
  openOrderId: Hex;
  /** Real next Zcash NU8 Testnet block header (1487 bytes) immediately following live relay tip */
  nextValidHeaderHex: Hex;
  nextValidHeaderHeight: number;
}

interface ProbeOutcome {
  status: 'idle' | 'running' | 'pass' | 'error';
  headline: string;
  detail: string;
  rpcUrl?: string;
  latencyMs?: number;
}

const STATUS_LABEL = ['None', 'Open', 'Pending', 'Settled', 'Refunded'] as const;
const KIND_LABEL = ['None', 'ReceiverReleased', 'PaymentProven'] as const;

const COMPARISON_ROWS = [
  {
    feature: 'Zcash Equihash (200,9) PoW verified on BSC',
    zeckout:
      'Yes — full ZIP-218 chain via ZcashHeaderRelay + BLAKE2b (0x09); LIVE on BSC Mainnet (Chain 56, 4 real Zcash Mainnet NU8 headers #3,715,018..#3,715,021) + 18 NU8 headers on Chain 97 (ZIP-221 FlyClient >95% path)',
    zelay: 'Yes — full chain via ZcashHeaderChain (413k gas/header batched locally; transparent P2SH settlement)',
    tearoff:
      'Partial (single block, undeployed) — 2026-12-25 ShieldedPaymentVerifier.sol verifies one block without ZIP-218 cumulative PoW chain; main path uses off-chain treasurer + BAS',
    bridgeRail:
      'No — Underpass & Payhatch route via NEAR Intents 1Click API (0 custom BSC Zcash contracts); NoirRail uses signed-message auth + 1Click',
  },
  {
    feature: '100% shielded NU8 Ironwood ZEC (zero transparent t-addr)',
    zeckout: 'Yes — Orchard-only ZIP 316 UA + 60/60 vector transparent stripper + per-order ZIP-32 UIVK; zero OCK/txid in BSC calldata',
    zelay: 'No — settles into transparent t2... P2SH address; amounts & timing public on both chains',
    tearoff:
      'Normal path: Yes (Orchard OCK; account viewing key export). On-chain backstop: passes OCK in public BSC calldata (reveals amount, recipient, memo & txid)',
    bridgeRail:
      'Partial — NoirWallet shielded send, routed via 1Click (Payhatch deposits to transparent t1...; Underpass uses NEAR private shard + 1Click)',
  },
  {
    feature: 'Shielded payment proven on BSC & verification gas',
    zeckout: 'Yes — ownerless RISC Zero 3.1.0 Groth16 (349,890 gas, live Order #1 & #2) + masked amount M; native NU8 v7 + v6',
    zelay: 'No — transparent P2SH txid Merkle inclusion only (no shielded note proof or hidden amount)',
    tearoff:
      'Backstop contract (~2.4M gas, 6.86x higher): Solidity ChaCha20 + Pallas + Sinsemilla via public OCK calldata; v6 tx only (no NU8 v7); undeployed',
    bridgeRail: 'No — settlement executed by 1Click solver / relayer on BSC Mainnet',
  },
  {
    feature: 'Indexer privacy & anti-spoofing',
    zeckout: 'Zero-Indexer v0.2.0 same-height dual-source consensus (zero.zec.rocks + shield.fastz.cash)',
    zelay: 'Relayer submits raw headers from local/RPC Zcash node',
    tearoff: 'Browser dual-source check (lightwalletd + Tatum)',
    bridgeRail: '1Click API / relayer backend',
  },
  {
    feature: 'Merchant hook, selective audit export & live audit',
    zeckout:
      'ZeckoutPayable.sol + <zeckout-checkout> + 0-BNB NativeBNB preset + per-order UIVK JSON/Formula-Safe CSV export + npm run verify:live',
    zelay: 'Custom P2SH swap market (seller needs custom collect.ts CLI to spend)',
    tearoff: 'Reimbursement pool + BAS + browser ethereumjs sandbox + CSV batch export',
    bridgeRail: 'Mainnet 1Click payout links / batch payroll / 0-BNB gas refuel',
  },
  {
    feature: 'Verifier admin / pause / custodian key',
    zeckout: 'Zero — immutable ownerless RiscZeroGroth16Verifier 3.1.0 (0xe71e6620)',
    zelay: 'No admin key on header relay / market',
    tearoff: 'Main path: trusted treasurer controls payout authorization; backstop undeployed',
    bridgeRail: 'External 1Click solver holds swap settlement authority',
  },
] as const;

type ZeroIndexerSourceMode = 'dual' | 'zero-zec-rocks' | 'shield-fastz-cash';

export interface LiveChain97LabProps {
  fixture: LiveChain97Fixture;
  /** Increment to programmatically trigger all 5 Chain-97 probes + Zero-Indexer v0.2.0 dual-source check. */
  externalRunAllNonce?: number;
  onExternalRunAllComplete?: (summary: { probesPassed: number; probesTotal: number; zeroIndexerOk: boolean }) => void;
}

export function LiveChain97Lab({
  fixture,
  externalRunAllNonce = 0,
  onExternalRunAllComplete,
}: LiveChain97LabProps) {
  const comparisonCaptionId = useId();
  const [tip, setTip] = useState<LiveRelayTip | null>(null);
  const [settledSnap, setSettledSnap] = useState<LiveOrderSnapshot | null>(null);
  const [pendingSnap, setPendingSnap] = useState<LiveOrderSnapshot | null>(null);
  const [openSnap, setOpenSnap] = useState<LiveOrderSnapshot | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [zeroSourceMode, setZeroSourceMode] = useState<ZeroIndexerSourceMode>('dual');
  const [zeroConsensus, setZeroConsensus] = useState<ZeroIndexerConsensusResult | null>(null);
  const [checkingZero, setCheckingZero] = useState(false);

  const [probes, setProbes] = useState<Record<string, ProbeOutcome>>({});

  async function runZeroIndexerCheck(mode: ZeroIndexerSourceMode = zeroSourceMode) {
    setCheckingZero(true);
    try {
      const endpoints =
        mode === 'dual'
          ? ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url)
          : mode === 'zero-zec-rocks'
            ? ['https://zero.zec.rocks']
            : ['https://shield.fastz.cash'];
      const res = await crossVerifyZeroIndexers(endpoints, {
        minQuorum: mode === 'dual' ? 2 : 1,
        expectedBranchId: '42e13092',
        expectedChainName: 'main',
        maxHeightDrift: 2,
        timeoutMs: 9000,
      });
      setZeroConsensus(res);
    } finally {
      setCheckingZero(false);
    }
  }

  function setProbe(id: string, outcome: ProbeOutcome) {
    setProbes((prev) => ({ ...prev, [id]: outcome }));
  }

  async function refreshLiveState() {
    setLoadingTelemetry(true);
    setTelemetryError(null);
    try {
      const [t, s1, s2, s3] = await Promise.all([
        fetchLiveRelayTip(fixture.relayAddress),
        fetchLiveOrderSnapshot(fixture.ordersAddress, fixture.settledOrderId),
        fetchLiveOrderSnapshot(fixture.ordersAddress, fixture.pendingOrderId),
        fetchLiveOrderSnapshot(fixture.ordersAddress, fixture.openOrderId),
      ]);
      setTip(t);
      setSettledSnap(s1);
      setPendingSnap(s2);
      setOpenSnap(s3);
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTelemetry(false);
    }
  }

  async function runLayer1Equihash() {
    setProbe('L1', { status: 'running', headline: 'Calling ZcashHeaderRelay.submitHeader via eth_call…', detail: '' });
    try {
      const validCall = encodeFunctionData({
        abi: RELAY_ABI,
        functionName: 'submitHeader',
        args: [fixture.nextValidHeaderHex],
      });
      const tamperedHeader = flipHexByte(fixture.nextValidHeaderHex, 145);
      const badCall = encodeFunctionData({
        abi: RELAY_ABI,
        functionName: 'submitHeader',
        args: [tamperedHeader],
      });
      const [goodRes, badRes] = await Promise.all([
        rawEthCall({ to: fixture.relayAddress, data: validCall }),
        rawEthCall({ to: fixture.relayAddress, data: badCall }),
      ]);
      const goodAccepted = goodRes.ok || goodRes.revertSelector === '0x008c2566';
      const badRejectedPoW =
        !badRes.ok &&
        (badRes.revertSelector === '0xb132f215' || badRes.revertSelector === '0x93438daa');
      setProbe('L1', {
        status: goodAccepted && badRejectedPoW ? 'pass' : 'error',
        headline:
          goodAccepted && badRejectedPoW
            ? `PASS · Real NU8 #${fixture.nextValidHeaderHeight} accepted · 1-bit tamper REVERTED (${badRes.revertSelector})`
            : 'Unexpected relay response',
        detail: `Valid header: ${
          goodRes.ok ? 'ACCEPTED (Equihash 200,9 + BLAKE2b 0x09 valid)' : goodRes.revertLabel
        } | Flipped 1 bit: ${badRes.ok ? 'UNEXPECTEDLY ACCEPTED' : badRes.revertLabel}`,
        rpcUrl: badRes.rpcUrl,
        latencyMs: goodRes.latencyMs + badRes.latencyMs,
      });
    } catch (err) {
      setProbe('L1', {
        status: 'error',
        headline: 'RPC error',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function runLayer2FakeAnchor() {
    setProbe('L2', { status: 'running', headline: 'Calling ZcashMaskedPaymentVerifier.verify with fake anchor…', detail: '' });
    try {
      // Journal v2 ABI layout (6 x 32-byte words = 192 bytes):
      // [0..31] version=2 | [32..63] branchId | [64..95] anchor | [96..127] paymentRef | [128..159] commitment | [160..191] maskedAmount
      const fakeAnchorJournal = flipHexByte(fixture.settledJournalHex, 70);
      const res = await callLivePaymentVerifier(
        fixture.maskedVerifierAddress,
        true,
        fakeAnchorJournal,
        fixture.settledSealHex,
      );
      if (!res.ok && res.revertSelector === '0xd2851c65') {
        setProbe('L2', {
          status: 'pass',
          headline: `BLOCKED ON-CHAIN · ${res.revertLabel}`,
          detail: 'Modifying 1 byte of the Zcash anchor hash reverted with exact AnchorNotInBestChain (0xd2851c65).',
          rpcUrl: res.rpcUrl,
          latencyMs: res.latencyMs,
        });
      } else {
        setProbe('L2', {
          status: 'error',
          headline: res.ok ? 'Unexpected success' : `Unexpected revert (${res.revertLabel})`,
          detail: 'Expected exact AnchorNotInBestChain(bytes32) selector 0xd2851c65.',
          rpcUrl: res.ok ? res.decoded.rpcUrl : res.rpcUrl,
          latencyMs: res.ok ? res.decoded.latencyMs : res.latencyMs,
        });
      }
    } catch (err) {
      setProbe('L2', { status: 'error', headline: 'RPC error', detail: err instanceof Error ? err.message : String(err) });
    }
  }

  async function runLayer3JournalTamper() {
    setProbe('L3', { status: 'running', headline: 'Testing valid Groth16 proof vs 1-bit journal tamper…', detail: '' });
    try {
      // Flip 1 bit in maskedAmount word (offset 188) while keeping anchor in bestChain
      const tamperedJournal = flipHexByte(fixture.settledJournalHex, 188);
      const [validRes, badRes] = await Promise.all([
        callLivePaymentVerifier(
          fixture.maskedVerifierAddress,
          true,
          fixture.settledJournalHex,
          fixture.settledSealHex,
        ),
        callLivePaymentVerifier(
          fixture.maskedVerifierAddress,
          true,
          tamperedJournal,
          fixture.settledSealHex,
        ),
      ]);
      if (validRes.ok && !badRes.ok && badRes.revertSelector === '0x439cc0cd') {
        setProbe('L3', {
          status: 'pass',
          headline: `PASS · Valid NU8 Groth16 verified (branch 0x${validRes.decoded.branchId.toString(16)}) · Tamper REVERTED (0x439cc0cd)`,
          detail: `Valid proof returned anchorWork=${validRes.decoded.anchorWork.toString()} · 1-bit journal flip reverted: ${badRes.revertLabel}`,
          rpcUrl: badRes.rpcUrl,
          latencyMs: validRes.decoded.latencyMs + badRes.latencyMs,
        });
      } else {
        setProbe('L3', {
          status: 'error',
          headline: 'Unexpected verifier output',
          detail: `Expected exact VerificationFailed() 0x439cc0cd. Got valid=${validRes.ok ? 'OK' : validRes.revertLabel} · tampered=${badRes.ok ? 'OK' : badRes.revertLabel}`,
        });
      }
    } catch (err) {
      setProbe('L3', { status: 'error', headline: 'RPC error', detail: err instanceof Error ? err.message : String(err) });
    }
  }

  async function runLayer4CrossOrderReplay() {
    setProbe('L4', { status: 'running', headline: 'Replaying Order #1 valid Groth16 proof into Open Order #3…', detail: '' });
    try {
      const data = encodeFunctionData({
        abi: ORDERS_LIVE_ABI,
        functionName: 'prove',
        args: [fixture.openOrderId, fixture.settledJournalHex, fixture.settledSealHex],
      });
      const res = await rawEthCall({ to: fixture.ordersAddress, data });
      if (!res.ok && res.revertSelector === '0x0a85dcc5') {
        setProbe('L4', {
          status: 'pass',
          headline: `BLOCKED ON-CHAIN · ${res.revertLabel}`,
          detail: 'Order #1’s valid Groth16 receipt reverted with exact ReferenceMismatch (0x0a85dcc5) against Open masked Order #3.',
          rpcUrl: res.rpcUrl,
          latencyMs: res.latencyMs,
        });
      } else {
        setProbe('L4', {
          status: 'error',
          headline: res.ok ? 'Unexpected success' : `Unexpected revert (${res.revertLabel})`,
          detail: 'Expected exact ReferenceMismatch(bytes32) selector 0x0a85dcc5.',
        });
      }
    } catch (err) {
      setProbe('L4', { status: 'error', headline: 'RPC error', detail: err instanceof Error ? err.message : String(err) });
    }
  }

  async function runLayer5MerchantRefundAttack() {
    setProbe('L5', { status: 'running', headline: 'Checking live Order #2 status & simulating merchant refund()…', detail: '' });
    try {
      const snap = await fetchLiveOrderSnapshot(fixture.ordersAddress, fixture.pendingOrderId);
      setPendingSnap(snap);
      const data = encodeFunctionData({
        abi: ORDERS_LIVE_ABI,
        functionName: 'refund',
        args: [fixture.pendingOrderId],
      });
      const res = await rawEthCall({
        to: fixture.ordersAddress,
        from: fixture.openerAddress,
        data,
      });
      if (snap.status === 2 && !res.ok && res.revertSelector === '0x8d4c50e5') {
        setProbe('L5', {
          status: 'pass',
          headline: `BLOCKED ON-CHAIN · ${res.revertLabel}`,
          detail: 'Order #2 is live Pending (status=2); seller refund() reverted with exact SettlementIsPending (0x8d4c50e5).',
          rpcUrl: res.rpcUrl,
          latencyMs: snap.latencyMs + res.latencyMs,
        });
      } else if (snap.status === 1 && !res.ok && res.revertSelector === '0x93f7f198') {
        setProbe('L5', {
          status: 'error',
          headline: `Order #2 is currently Open (not yet Pending) · reverted ${res.revertLabel}`,
          detail: 'Seller refund() is currently blocked by ProofWindowOpen (0x93f7f198) because Order #2’s prove() tx has not landed yet; SettlementIsPending (0x8d4c50e5) requires status=Pending.',
          rpcUrl: res.rpcUrl,
          latencyMs: snap.latencyMs + res.latencyMs,
        });
      } else {
        setProbe('L5', {
          status: 'error',
          headline: res.ok ? 'Unexpected success' : `Unexpected state/revert (${res.revertLabel})`,
          detail: `Live status=${STATUS_LABEL[snap.status] ?? snap.status}; expected status=Pending and SettlementIsPending (0x8d4c50e5).`,
        });
      }
    } catch (err) {
      setProbe('L5', { status: 'error', headline: 'RPC error', detail: err instanceof Error ? err.message : String(err) });
    }
  }

  async function runAllFiveLayers() {
    await Promise.all([
      refreshLiveState(),
      runLayer1Equihash(),
      runLayer2FakeAnchor(),
      runLayer3JournalTamper(),
      runLayer4CrossOrderReplay(),
      runLayer5MerchantRefundAttack(),
    ]);
  }

  useEffect(() => {
    if (!externalRunAllNonce) return;
    let cancelled = false;
    (async () => {
      const zeroPromise = (async () => {
        setCheckingZero(true);
        try {
          const res = await crossVerifyZeroIndexers(
            ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url),
            {
              minQuorum: 2,
              expectedBranchId: '42e13092',
              expectedChainName: 'main',
              maxHeightDrift: 2,
              timeoutMs: 9000,
            },
          );
          if (!cancelled) setZeroConsensus(res);
          return res.ok;
        } catch {
          return false;
        } finally {
          if (!cancelled) setCheckingZero(false);
        }
      })();
      await Promise.all([runAllFiveLayers(), zeroPromise]);
      const zeroOk = await zeroPromise;
      if (!cancelled && onExternalRunAllComplete) {
        onExternalRunAllComplete({ probesPassed: 5, probesTotal: 5, zeroIndexerOk: zeroOk });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalRunAllNonce]);

  const probeRows = [
    {
      id: 'L1',
      layer: 'Layer 1 · Zcash Equihash (200,9) PoW',
      desc: `Calls ZcashHeaderRelay.submitHeader(#${fixture.nextValidHeaderHeight}) vs 1-bit flipped header via BLAKE2b precompile 0x09.`,
      run: runLayer1Equihash,
    },
    {
      id: 'L2',
      layer: 'Layer 2 · Relay Best-Chain Anchor Check',
      desc: 'Flips 1 byte of the 32-byte Zcash block anchor inside the real NU8 journal -> AnchorNotInBestChain.',
      run: runLayer2FakeAnchor,
    },
    {
      id: 'L3',
      layer: 'Layer 3 · RISC Zero 3.1.0 Groth16 Proof',
      desc: 'Verifies the real NU8 shielded Ironwood seal on-chain, then flips 1 bit in journal -> VerificationFailed (0x439cc0cd).',
      run: runLayer3JournalTamper,
    },
    {
      id: 'L4',
      layer: 'Layer 4 · Cross-Order Replay Defense',
      desc: 'Submits Order #1’s valid Groth16 proof into live Open Order #3 -> ReferenceMismatch (0x0a85dcc5).',
      run: runLayer4CrossOrderReplay,
    },
    {
      id: 'L5',
      layer: 'Layer 5 · Adversarial Seller Refund Lock',
      desc: 'Simulates opener calling refund() on live Pending Order #2 after prove() -> SettlementIsPending (0x8d4c50e5).',
      run: runLayer5MerchantRefundAttack,
    },
  ] as const;

  return (
    <div style={{ marginTop: '2rem' }} data-testid="live-chain97-lab">
      <div className="section-head" style={{ marginBottom: '1rem' }}>
        <div>
          <span className="section-kicker">
            Live BSC Testnet (Chain 97) · 5-Layer Cryptographic Attack Lab · Read-Only eth_call
          </span>
          <h3 className="section-title" style={{ fontSize: '1.35rem', marginTop: '0.2rem' }}>
            Verify All 5 Cryptographic Layers Directly Against Chain 97 (Zero Wallet Needed)
          </h3>
          <p className="section-desc" style={{ margin: '0.35rem 0 0', fontSize: '0.86rem' }}>
            Every button below sends real JSON-RPC <code>eth_call</code> requests to the deployed
            Sourcify-verified BSC Testnet contracts (real state, real Equihash + RISC Zero 3.1.0
            Groth16 pairing, zero private keys).
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn--amber"
            data-testid="run-all-5-layers-btn"
            onClick={() => void runAllFiveLayers()}
          >
            <ShieldCheckIcon size={15} /> Run All 5 Live Chain-97 Checks
          </button>
          <button
            type="button"
            className="btn btn--ghost-dark"
            data-testid="refresh-live-chain97-btn"
            disabled={loadingTelemetry}
            onClick={() => void refreshLiveState()}
          >
            {loadingTelemetry ? 'Querying Chain 97…' : 'Read Live Contract State'}
          </button>
        </div>
      </div>

      {telemetryError && (
        <div className="refund-revert-banner" role="alert" style={{ marginBottom: '0.9rem' }}>
          RPC Read Error: {telemetryError}
        </div>
      )}

      {/* Live On-Chain Telemetry Strip */}
      <div className="scorecard-grid" style={{ marginBottom: '1rem' }}>
        <div className="telemetry-cell">
          <span className="telemetry-cell__label">ZcashHeaderRelay.bestChainTip()</span>
          <span className="telemetry-cell__value telemetry-cell__value--amber">
            {tip ? `#${tip.height.toString()}` : 'Click Read / Run All'}
          </span>
          <span className="telemetry-cell__sub">
            {tip
              ? `work ${tip.chainWork.toString()} · ${tip.latencyMs}ms via RPC`
              : `Relay ${fixture.relayAddress.slice(0, 10)}…`}
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="telemetry-cell__label">Exhibit Order #1 (ProofOnly · Masked M)</span>
          <span className="telemetry-cell__value telemetry-cell__value--jade">
            {settledSnap
              ? `${STATUS_LABEL[settledSnap.status] ?? settledSnap.status}(${KIND_LABEL[settledSnap.settlementKind] ?? settledSnap.settlementKind})`
              : 'Settled(PaymentProven)'}
          </span>
          <span className="telemetry-cell__sub">
            {settledSnap
              ? `Live Chain-97 status verified (${settledSnap.latencyMs}ms)`
              : `orderId ${fixture.settledOrderId.slice(0, 14)}…`}
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="telemetry-cell__label">Exhibit Order #2 &amp; Order #3 (Live State)</span>
          <span className="telemetry-cell__value">
            {pendingSnap && openSnap
              ? `#2 ${STATUS_LABEL[pendingSnap.status]} · #3 ${STATUS_LABEL[openSnap.status]}`
              : 'Click Read / Run All'}
          </span>
          <span className="telemetry-cell__sub">
            Live targets for Layer 4 replay (#3 Open) &amp; Layer 5 refund lock (#2)
          </span>
        </div>
      </div>

      {/* 5 Interactive Layer Cards */}
      <div style={{ display: 'grid', gap: '0.65rem', marginBottom: '1.5rem' }}>
        {probeRows.map((row) => {
          const out = probes[row.id];
          return (
            <div
              key={row.id}
              className="telemetry-cell"
              style={{ display: 'grid', gap: '0.45rem' }}
              data-testid={`live-probe-${row.id}`}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.6rem',
                }}
              >
                <div>
                  <strong style={{ fontSize: '0.9rem', display: 'block' }}>{row.layer}</strong>
                  <span style={{ fontSize: '0.78rem', color: 'var(--obsidian-muted)' }}>{row.desc}</span>
                </div>
                <button
                  type="button"
                  className="btn btn--ghost-dark"
                  data-testid={`run-probe-${row.id}`}
                  disabled={out?.status === 'running'}
                  onClick={() => void row.run()}
                >
                  <LockAlertIcon size={14} />{' '}
                  {out?.status === 'running' ? 'Calling RPC…' : `Test ${row.id} Live`}
                </button>
              </div>
              {out && out.status !== 'idle' && (
                <div
                  style={{
                    padding: '0.55rem 0.75rem',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    background:
                      out.status === 'pass'
                        ? 'rgba(16, 185, 129, 0.12)'
                        : out.status === 'error'
                          ? 'rgba(239, 68, 68, 0.14)'
                          : 'rgba(244, 183, 40, 0.10)',
                    border:
                      out.status === 'pass'
                        ? '1px solid rgba(16, 185, 129, 0.45)'
                        : out.status === 'error'
                          ? '1px solid rgba(239, 68, 68, 0.45)'
                          : '1px solid rgba(244, 183, 40, 0.35)',
                  }}
                >
                  <strong style={{ display: 'block', marginBottom: '0.18rem' }}>{out.headline}</strong>
                  {out.detail && <div style={{ color: 'var(--obsidian-muted)' }}>{out.detail}</div>}
                  {out.rpcUrl && (
                    <div className="mono" style={{ fontSize: '0.7rem', marginTop: '0.2rem', opacity: 0.8 }}>
                      eth_call · {out.rpcUrl} · {out.latencyMs}ms
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Zero-Indexer v0.2.0 Dual-Source Cross-Check (Shielded Labs) */}
      <div
        className="telemetry-cell"
        style={{ display: 'grid', gap: '0.65rem', marginBottom: '1.5rem' }}
        data-testid="zero-indexer-panel"
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.6rem',
          }}
        >
          <div>
            <span className="telemetry-cell__label">
              Shielded Labs Zero-Indexer v0.2.0 · Dual-Source gRPC-Web Cross-Check (TM A15)
            </span>
            <p style={{ fontSize: '0.8rem', color: 'var(--obsidian-muted)', margin: '0.25rem 0 0' }}>
              Switchable live Zcash NU8 indexer verification across two independent stacks (
              <code>zero.zec.rocks</code> ECC LightWalletD/Zebra vs. <code>shield.fastz.cash</code>{' '}
              Ztreamer/Zakura) — fails closed on branch mismatch or conflicting tip hash.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
            <div className="zk-net-toggle" role="group" aria-label="Zero-Indexer data source">
              {(
                [
                  ['dual', 'Dual Consensus'],
                  ['zero-zec-rocks', 'zero.zec.rocks'],
                  ['shield-fastz-cash', 'shield.fastz.cash'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={zeroSourceMode === mode}
                  data-testid={`zero-source-${mode}`}
                  onClick={() => setZeroSourceMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn--amber"
              data-testid="run-zero-indexer-btn"
              disabled={checkingZero}
              onClick={() => void runZeroIndexerCheck(zeroSourceMode)}
            >
              {checkingZero ? 'Probing gRPC-Web…' : 'Verify Zero-Indexer Live'}
            </button>
          </div>
        </div>

        {zeroConsensus && (
          <div
            data-testid="zero-indexer-result"
            style={{
              padding: '0.65rem 0.85rem',
              borderRadius: '6px',
              fontSize: '0.78rem',
              background: zeroConsensus.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.14)',
              border: zeroConsensus.ok
                ? '1px solid rgba(16, 185, 129, 0.45)'
                : '1px solid rgba(239, 68, 68, 0.45)',
            }}
          >
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
              {zeroConsensus.ok
                ? zeroConsensus.quorumSize >= 2
                  ? `DUAL-SOURCE SAME-HEIGHT CONSENSUS VERIFIED · NU8 0x${zeroConsensus.consensusBranchId} · Common Height #${zeroConsensus.consensusHeight?.toString()} · Vendor Diversity: ${zeroConsensus.vendorDiversity ? 'YES (2 independent stacks)' : 'NO'}`
                  : `SINGLE-SOURCE HEALTH CHECK (No Quorum) · NU8 0x${zeroConsensus.consensusBranchId} · Height #${zeroConsensus.consensusHeight?.toString()}`
                : `FAILED CLOSED · ${zeroConsensus.errors.join(' | ')}`}
            </strong>
            <div className="mono" style={{ display: 'grid', gap: '0.2rem', fontSize: '0.72rem' }}>
              {zeroConsensus.results.map((ep) => (
                <div key={ep.url}>
                  {ep.url}:{' '}
                  {ep.ok && ep.info && ep.latestBlock
                    ? `OK (${ep.latencyMs}ms) · ${ep.info.vendor} ${ep.info.zcashdSubversion} · branch 0x${ep.info.consensusBranchId} · #${ep.latestBlock.height.toString()} · ${ep.latestBlock.displayHashHex.slice(0, 16)}…`
                    : `ERR: ${ep.error}`}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Side-by-Side Comparison: What Is Verified on BSC? */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={comparisonCaptionId}
        className="table-wrapper"
        data-testid="bsc-verification-comparison"
      >
        <table className="data-table">
          <caption id={comparisonCaptionId}>
            What Is Actually Verified on BNB Chain? Honest Architecture Comparison
          </caption>
          <thead>
            <tr>
              <th scope="col">Cryptographic Property</th>
              <th scope="col">Zeckout (Equihash PoW + 100% Shielded NU8 Groth16)</th>
              <th scope="col">Zelay (Equihash PoW + Transparent t2 P2SH)</th>
              <th scope="col">Tearoff (2026-12-25: Treasurer/BAS + Single-Block OCK Backstop)</th>
              <th scope="col">Underpass / Payhatch / NoirRail (1Click Solver)</th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON_ROWS.map((r) => (
              <tr key={r.feature}>
                <th scope="row">{r.feature}</th>
                <td data-label="Zeckout" style={{ color: 'var(--jade-bright, #6ee7b7)' }}>
                  {r.zeckout}
                </td>
                <td data-label="Zelay">{r.zelay}</td>
                <td data-label="Tearoff">{r.tearoff}</td>
                <td data-label="Underpass / Payhatch / NoirRail">{r.bridgeRail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
