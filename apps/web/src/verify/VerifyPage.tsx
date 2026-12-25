import { useEffect, useState } from 'react';
import {
  bytesToHex,
  computeOrderId,
  computePaymentRef,
  computeReceiverCommitment,
  createWasmUivkDeriver,
  extractOrchardOnlyReceiver43,
  formatZatoshiAsZec,
  parsePaymentMemo,
  type Address,
  type CheckoutPayload,
} from '@zeckout/sdk';
import {
  buildSelectiveUivkAuditPackage,
  decodeReceiptFragment,
  parseReceiptJson,
  triggerReceiptDownload,
  triggerSelectiveAuditDownload,
} from '../lib/receipt.js';
import { fetchLiveOrderSnapshot, type LiveOrderSnapshot } from '../lib/bscLive.js';
import { ZECKOUT_ORDERS_TESTNET } from '../data/catalog.js';

/** Canonical trusted ZeckoutOrders contracts by chainId (H3 defense: never trust arbitrary receipt contractAddress). */
const TRUSTED_ZECKOUT_CONTRACTS: Record<number, Address> = {
  97: ZECKOUT_ORDERS_TESTNET,
};

const MODE_INDEX: Record<CheckoutPayload['mode'], number> = {
  PayerEnforceable: 0,
  OpenerTrusted: 1,
  ProofOnly: 2,
};

interface VerificationReport {
  localOk: boolean;
  onChainVerified: boolean;
  uivkDerivedMatch: boolean | null;
  derivedReceiverHex?: string;
  computedCommitment: string;
  computedOrderId: string;
  computedPaymentRef: string;
  memoRefMatch: boolean;
  onChain?: LiveOrderSnapshot;
  onChainError?: string;
  errors: string[];
}

const STATUS_NAMES = ['None', 'Open', 'Pending', 'Settled', 'Refunded'] as const;
const KIND_NAMES = ['None', 'ReceiverReleased', 'PaymentProven'] as const;
const MODE_NAMES = ['PayerEnforceable', 'OpenerTrusted', 'ProofOnly'] as const;

export function VerifyPage() {
  const [payload, setPayload] = useState<CheckoutPayload | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [busy, setBusy] = useState(false);

  async function runVerification(p: CheckoutPayload) {
    setBusy(true);
    setParseError(null);
    const errors: string[] = [];
    try {
      // H3: Enforce pinned canonical ZeckoutOrders contract for the declared chainId
      const trustedContract = TRUSTED_ZECKOUT_CONTRACTS[p.chainId];
      if (!trustedContract) {
        errors.push(`Unsupported or unpinned chainId: ${p.chainId}`);
      } else if (p.contractAddress.toLowerCase() !== trustedContract.toLowerCase()) {
        errors.push(
          `Untrusted contractAddress ${p.contractAddress}: expected canonical ZeckoutOrders ${trustedContract}`,
        );
      }

      const computedOrderId = computeOrderId(p.opener, p.openNonce);
      if (computedOrderId.toLowerCase() !== p.orderId.toLowerCase()) {
        errors.push(`orderId mismatch: expected ${computedOrderId}`);
      }
      const computedPaymentRef = computePaymentRef(p.chainId, p.contractAddress, p.orderId);
      const parsedMemo = parsePaymentMemo(p.memo);
      const memoRefMatch = parsedMemo?.toLowerCase() === computedPaymentRef.toLowerCase();
      if (!memoRefMatch) {
        errors.push('Memo does not bind computed paymentRef');
      }

      const receiver43 = extractOrchardOnlyReceiver43(p.receiverUa, p.zcashNetwork);
      const computedCommitment = computeReceiverCommitment(p.saltHex, receiver43);

      let uivkDerivedMatch: boolean | null = null;
      let derivedReceiverHex: string | undefined;
      if (p.uivk) {
        try {
          const deriver = createWasmUivkDeriver();
          const derived = await deriver.deriveOrchardReceiver43(
            p.uivk,
            p.zcashNetwork,
            receiver43.slice(0, 11),
          );
          derivedReceiverHex = bytesToHex(derived);
          uivkDerivedMatch = derivedReceiverHex === bytesToHex(receiver43);
          if (!uivkDerivedMatch) {
            errors.push('WASM Pallas UIVK derivation does NOT match checkout Orchard UA receiver');
          }
        } catch (err) {
          uivkDerivedMatch = false;
          errors.push(`WASM UIVK check failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else if (p.mode !== 'OpenerTrusted') {
        errors.push('Missing per-order UIVK for proof-enforceable order');
      }

      const localOk = errors.length === 0;
      let onChain: LiveOrderSnapshot | undefined;
      let onChainError: string | undefined;
      let onChainVerified = false;

      if (trustedContract && p.contractAddress.toLowerCase() === trustedContract.toLowerCase()) {
        try {
          onChain = await fetchLiveOrderSnapshot(trustedContract, p.orderId);
          if (onChain.status === 0) {
            onChainError = 'Order not found on BSC Testnet (status = None; offline demo receipt or wrong orderId)';
          } else {
            // H3: Compare ALL critical on-chain escrow terms against receipt
            if (onChain.opener.toLowerCase() !== p.opener.toLowerCase()) {
              errors.push(`On-chain opener mismatch: ${onChain.opener} != ${p.opener}`);
            }
            if (onChain.payee.toLowerCase() !== p.payee.toLowerCase()) {
              errors.push(`On-chain payee mismatch: ${onChain.payee} != ${p.payee}`);
            }
            if (onChain.receiverCommitment.toLowerCase() !== computedCommitment.toLowerCase()) {
              errors.push('On-chain receiverCommitment does NOT match keccak256(salt || receiver43)');
            }
            if (onChain.masked !== p.masked) {
              errors.push(`On-chain masked flag mismatch: chain=${onChain.masked} vs receipt=${p.masked}`);
            }
            if (onChain.zatoshiOrMask !== p.zatoshiOrMask) {
              errors.push(
                `On-chain zatoshiOrMask mismatch: chain=${onChain.zatoshiOrMask.toString()} vs receipt=${p.zatoshiOrMask.toString()}`,
              );
            }
            if (onChain.deadline !== p.deadline) {
              errors.push(
                `On-chain deadline mismatch: chain=${onChain.deadline.toString()} vs receipt=${p.deadline.toString()}`,
              );
            }
            if (onChain.mode !== MODE_INDEX[p.mode]) {
              errors.push(
                `On-chain mode mismatch: chain=${MODE_NAMES[onChain.mode] ?? onChain.mode} vs receipt=${p.mode}`,
              );
            }
            onChainVerified = errors.length === 0;
          }
        } catch (err) {
          onChainError = err instanceof Error ? err.message : String(err);
        }
      }

      setReport({
        localOk,
        onChainVerified,
        uivkDerivedMatch,
        ...(derivedReceiverHex ? { derivedReceiverHex } : {}),
        computedCommitment,
        computedOrderId,
        computedPaymentRef,
        memoRefMatch,
        ...(onChain ? { onChain } : {}),
        ...(onChainError ? { onChainError } : {}),
        errors,
      });
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err));
      setReport(null);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (window.location.hash && window.location.hash.length > 1) {
      const rawHash = window.location.hash;
      // M6: Strip fragment from address bar immediately after reading to minimize browser history exposure
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // ignore in restricted environments
      }
      try {
        const decoded = decodeReceiptFragment(rawHash);
        setPayload(decoded);
        void runVerification(decoded);
      } catch (err) {
        setParseError(`Invalid URL fragment receipt: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }, []);

  async function handleFileUpload(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseReceiptJson(text);
      setPayload(parsed);
      await runVerification(parsed);
    } catch (err) {
      setParseError(`Invalid receipt JSON file: ${err instanceof Error ? err.message : String(err)}`);
      setReport(null);
    }
  }

  const allVerified = Boolean(report && report.localOk && report.onChainVerified && report.errors.length === 0);
  const localOnlyUnverified = Boolean(
    report && report.localOk && !report.onChainVerified && report.errors.length === 0,
  );

  return (
    <main className="section-obsidian" style={{ minHeight: '100vh', padding: '2.5rem 0' }}>
      <div className="container" style={{ maxWidth: '880px' }}>
        <div className="section-head" style={{ marginBottom: '1.5rem' }}>
          <div>
            <span className="section-kicker">
              Top-Level Origin Verifier (ZK-RT-12 Defense) · Canonical Contract Pinned
            </span>
            <h1 className="section-title" style={{ marginTop: '0.35rem' }}>
              Zeckout Independent Buyer Verifier
            </h1>
            <p className="section-desc">
              Verify an order’s per-order ZIP 316 UIVK on the Pallas curve via bundled{' '}
              <code>orchard 0.17</code> Rust/WASM and cross-check every escrow term against the
              pinned BSC Testnet <code>ZeckoutOrders</code> contract (
              <code>{ZECKOUT_ORDERS_TESTNET}</code>) — outside any merchant’s DOM.
            </p>
          </div>
          <a href="./" className="btn btn--ghost-dark">
            ← Back to Storefront
          </a>
        </div>

        <div className="lab-controls" style={{ marginBottom: '1.5rem' }}>
          <label
            htmlFor="receipt-upload"
            style={{ display: 'block', fontWeight: 700, marginBottom: '0.5rem' }}
          >
            Load Buyer Protection Receipt (<code>.zeckout-receipt.json</code>)
          </label>
          <input
            id="receipt-upload"
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileUpload(e.target.files?.[0] ?? null)}
            style={{ color: 'var(--obsidian-ink)' }}
          />
          <p style={{ fontSize: '0.8rem', color: 'var(--obsidian-muted)', marginTop: '0.5rem' }}>
            URL fragments (<code>#...</code>) are never transmitted in HTTP requests and are stripped
            from the address bar on load; however, opening a fragment link may still appear in local
            browser history. For maximum privacy on sensitive orders, download and upload{' '}
            <code>.zeckout-receipt.json</code> locally instead of using fragment links.
          </p>
        </div>

        {parseError && (
          <div className="refund-revert-banner" role="alert" style={{ marginBottom: '1rem' }}>
            {parseError}
          </div>
        )}

        {busy && <p className="mono">Running orchard 0.17 WASM Pallas derivation &amp; BSC RPC check…</p>}

        {payload && report && (
          <div className="lab-controls" style={{ gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <span
                className={`badge ${
                  allVerified ? 'badge--jade' : localOnlyUnverified ? 'badge--amber' : 'badge--crimson'
                }`}
                data-testid="verify-status-badge"
              >
                {allVerified
                  ? 'LOCAL WASM + LIVE CHAIN-97 ESCROW VERIFIED'
                  : localOnlyUnverified
                    ? 'LOCAL CRYPTO OK — ON-CHAIN ESCROW NOT VERIFIED'
                    : 'VERIFICATION FAILED — DO NOT PAY'}
              </span>
              <button
                type="button"
                className="btn btn--amber"
                onClick={() => triggerReceiptDownload(payload)}
              >
                Download .zeckout-receipt.json
              </button>
            </div>

            {report.errors.length > 0 && (
              <div className="refund-revert-banner" role="alert">
                {report.errors.map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </div>
            )}

            <div className="scorecard-grid">
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">Orchard WASM Pallas UIVK</span>
                <span
                  className={`telemetry-cell__value ${
                    report.uivkDerivedMatch === true
                      ? 'telemetry-cell__value--jade'
                      : 'telemetry-cell__value--amber'
                  }`}
                >
                  {report.uivkDerivedMatch === true
                    ? 'MATCH (Pallas)'
                    : report.uivkDerivedMatch === false
                      ? 'MISMATCH'
                      : 'N/A (OpenerTrusted)'}
                </span>
                <span className="telemetry-cell__sub">Bundled 70 KB orchard 0.17 WASM</span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">ZEC Amount &amp; Mode</span>
                <span className="telemetry-cell__value">
                  {formatZatoshiAsZec(payload.zatoshi)} ZEC
                </span>
                <span className="telemetry-cell__sub">
                  {payload.mode} · {payload.masked ? 'Amount Masked (M)' : 'Plain Amount'}
                </span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">Live BSC Chain-97 Escrow</span>
                <span
                  className={`telemetry-cell__value ${
                    report.onChainVerified ? 'telemetry-cell__value--jade' : 'telemetry-cell__value--amber'
                  }`}
                >
                  {report.onChain && report.onChain.status > 0
                    ? `${STATUS_NAMES[report.onChain.status] ?? report.onChain.status} (${KIND_NAMES[report.onChain.settlementKind] ?? ''})`
                    : 'Not verified on-chain'}
                </span>
                <span className="telemetry-cell__sub">
                  {report.onChain && report.onChain.status > 0
                    ? `Mode: ${MODE_NAMES[report.onChain.mode]} · ${report.onChain.latencyMs}ms RPC`
                    : report.onChainError ?? 'Chain-97 check failed'}
                </span>
              </div>
            </div>

            <div className="telemetry-cell">
              <span className="telemetry-cell__label">Cryptographic Commitments</span>
              <code className="mono" style={{ fontSize: '0.74rem', wordBreak: 'break-all', display: 'block', marginTop: '0.3rem' }}>
                contract: {payload.contractAddress}
                <br />
                orderId: {report.computedOrderId}
                <br />
                paymentRef: {report.computedPaymentRef}
                <br />
                receiverCommitment: {report.computedCommitment}
              </code>
            </div>

            <div className="telemetry-cell" data-testid="selective-uivk-audit-export">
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
                    Selective Single-Order UIVK Audit Export (JSON &amp; Formula-Safe CSV)
                  </span>
                  <p style={{ fontSize: '0.8rem', color: 'var(--obsidian-muted)', margin: '0.3rem 0 0' }}>
                    Share cryptographic proof for <strong>one</strong> order without exporting a
                    full-wallet viewing key. CSV output neutralizes leading <code>=</code>,{' '}
                    <code>+</code>, <code>-</code>, <code>@</code>, tab, and CR characters against
                    spreadsheet formula injection.
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn--ghost-dark"
                    data-testid="export-audit-json-btn"
                    onClick={() => {
                      const onChainStatus =
                        report.onChain && report.onChain.status > 0
                          ? `${STATUS_NAMES[report.onChain.status] ?? report.onChain.status}(${KIND_NAMES[report.onChain.settlementKind] ?? ''})`
                          : 'unverified-offline';
                      const pkg = buildSelectiveUivkAuditPackage(payload, {
                        paymentRef: report.computedPaymentRef,
                        receiverCommitment: report.computedCommitment,
                        uivkPallasMatch: report.uivkDerivedMatch,
                        onChainStatus,
                      });
                      triggerSelectiveAuditDownload(pkg, 'json');
                    }}
                  >
                    Export Selective Audit JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn--amber"
                    data-testid="export-audit-csv-btn"
                    onClick={() => {
                      const onChainStatus =
                        report.onChain && report.onChain.status > 0
                          ? `${STATUS_NAMES[report.onChain.status] ?? report.onChain.status}(${KIND_NAMES[report.onChain.settlementKind] ?? ''})`
                          : 'unverified-offline';
                      const pkg = buildSelectiveUivkAuditPackage(payload, {
                        paymentRef: report.computedPaymentRef,
                        receiverCommitment: report.computedCommitment,
                        uivkPallasMatch: report.uivkDerivedMatch,
                        onChainStatus,
                      });
                      triggerSelectiveAuditDownload(pkg, 'csv');
                    }}
                  >
                    Export Formula-Safe CSV
                  </button>
                </div>
              </div>
            </div>

            <div className="telemetry-cell">
              <span className="telemetry-cell__label">
                Unresponsive Seller? Force Delivery with Your GPU (Honest Hardware Requirement)
              </span>
              <p style={{ fontSize: '0.8rem', color: 'var(--obsidian-muted)', margin: '0.4rem 0' }}>
                Proving a shielded NU8 Ironwood payment in RISC Zero 3.1.0 requires an NVIDIA GPU
                (CPU proving takes ~8h; browsers cannot generate this proof). Save your{' '}
                <code>.zeckout-receipt.json</code> and run on any GPU machine you control:
              </p>
              <code className="timeline-step__code" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>
                {`seam witness --txid <YOUR_ZCASH_TXID> --uivk-file order.uivk --salt-file order.salt --anchor <ANCHOR_HEIGHT> --out witness.json\nSEAM_PAYMENT_ELF=payment-test.bin seam prove witness.json payment.receipt\nseam groth16 payment.receipt seal.json\ncast send ${payload.contractAddress} "prove(bytes32,bytes,bytes)" ${payload.orderId} <JOURNAL> <SEAL>`}
              </code>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
