import { useId, useState } from 'react';
import {
  evidenceData,
  LIVE_BSC_TESTNET_CONTRACTS,
  LIVE_BSC_TESTNET_SMOKE_TXS,
  MEASURED_BENCHMARKS,
} from '../data/projectData.js';
import { CopyIcon } from './Icons.js';

const EIGHT_LINE_EMBED_SNIPPET = `<script type="module" src="./zeckout-element.js"></script>
<zeckout-checkout
  product-id="bep20-quota"
  mode="PayerEnforceable"
  data-chain-id="97"
  data-contract="0x3b25cDec0D652923921B34a9D5Cc261955f2B56b"
  data-zcash-network="testnet"
></zeckout-checkout>`;

export function EmbedAndEvidence() {
  const [copied, setCopied] = useState(false);
  const [chainFilter, setChainFilter] = useState<string>('all');
  const contractsCaptionId = useId();
  const evidenceCaptionId = useId();

  const chains = ['all', ...Array.from(new Set(evidenceData.map((e) => e.chain)))];
  const filtered =
    chainFilter === 'all'
      ? evidenceData
      : evidenceData.filter((item) => item.chain === chainFilter);

  async function handleCopySnippet() {
    try {
      await navigator.clipboard?.writeText(EIGHT_LINE_EMBED_SNIPPET);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section id="evidence" className="section-obsidian" aria-labelledby="evidence-heading">
      <div className="container">
        <div className="section-head">
          <div>
            <span className="section-kicker">Developer Embed &amp; Verification Ledger</span>
            <h2 id="evidence-heading" className="section-title">
              8-Line Drop-In Component. Auditable Evidence Ledger.
            </h2>
            <p className="section-desc">
              Merchants embed shielded ZEC checkout with a single standards-compliant Shadow DOM
              custom element. Every claim below is anchored directly in <code>evidence.json</code>{' '}
              and <code>docs/verify/CORE-SDK-VERIFY.md</code>.
            </p>
          </div>
          <span className="badge badge--amber">Zero External CDN · Static dist/ Ready</span>
        </div>

        <div className="embed-grid">
          {/* 8-line embed guide */}
          <div className="code-card">
            <div className="code-card__header">
              <span>merchant-checkout.html (8 lines · bundle: dist/zeckout-element.js)</span>
              <button
                type="button"
                className="btn btn--ghost-dark"
                style={{ padding: '0.3rem 0.65rem', fontSize: '0.74rem' }}
                onClick={() => void handleCopySnippet()}
              >
                <CopyIcon size={13} /> {copied ? 'Copied' : 'Copy Snippet'}
              </button>
            </div>
            <pre data-testid="embed-snippet">
              <code>{EIGHT_LINE_EMBED_SNIPPET}</code>
            </pre>
            <div
              style={{
                padding: '0.9rem 1.15rem',
                borderTop: '1px solid var(--obsidian-border)',
                fontSize: '0.8rem',
                color: 'var(--obsidian-muted)',
              }}
            >
              Emits composed DOM events: <code>zeckout:verified</code>, <code>zeckout:locked</code>,
              and <code>zeckout:paid</code>. Exposes CSS custom states{' '}
              <code>:state(verified)</code> and <code>:state(locked)</code> via{' '}
              <code>ElementInternals</code>. Note (ZK-RT-12): Shadow DOM isolates CSS/DOM, not a
              malicious merchant page; production A6 defense hosts A3 verification inside a
              cross-origin iframe or NoirWallet extension.
            </div>
          </div>

          {/* Verification Scorecard */}
          <div className="lab-controls">
            <p className="zk-section-label">Verified Engineering Scorecard</p>
            <div className="scorecard-grid">
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">Foundry Suite</span>
                <span className="telemetry-cell__value telemetry-cell__value--jade">
                  {MEASURED_BENCHMARKS.foundryLocalTests}/{MEASURED_BENCHMARKS.foundryLocalTests}
                </span>
                <span className="telemetry-cell__sub">
                  30 unit (incl. ZeckoutPayable) + 1 inv suite = 31 local (+ {MEASURED_BENCHMARKS.foundryBscForkTests} fork = {MEASURED_BENCHMARKS.foundryTotalTests})
                </span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">Mutation Kill Rate</span>
                <span className="telemetry-cell__value telemetry-cell__value--jade">
                  {MEASURED_BENCHMARKS.mutationsKilled}/{MEASURED_BENCHMARKS.mutationsTotal}
                </span>
                <span className="telemetry-cell__sub">100% killed · Slither 0 vulns</span>
              </div>
              <div className="telemetry-cell">
                <span className="telemetry-cell__label">SDK &amp; Watcher</span>
                <span className="telemetry-cell__value telemetry-cell__value--amber">
                  {MEASURED_BENCHMARKS.sdkTests} + {MEASURED_BENCHMARKS.watcherTests}
                </span>
                <span className="telemetry-cell__sub">
                  {MEASURED_BENCHMARKS.sdkTests} @zeckout/sdk (60/60 ZIP-316 + Zero-Indexer) · {MEASURED_BENCHMARKS.watcherTests} @zeckout/watcher
                </span>
              </div>
            </div>

            <div className="telemetry-cell">
              <span className="telemetry-cell__label">
                Day-1 NU8 Testnet Shielded Payment (Voluntarily Disclosed Demo Account)
              </span>
              <code
                className="mono"
                style={{
                  display: 'block',
                  fontSize: '0.76rem',
                  color: 'var(--zcash-amber-bright)',
                  wordBreak: 'break-all',
                  marginTop: '0.3rem',
                }}
              >
                {MEASURED_BENCHMARKS.day1FaucetTxid}
              </code>
              <span className="telemetry-cell__sub">
                {MEASURED_BENCHMARKS.day1FaucetAmountTaz} · Height{' '}
                {MEASURED_BENCHMARKS.day1FaucetHeight.toLocaleString()} · tx v6 · NU8 branch{' '}
                {MEASURED_BENCHMARKS.nu8BranchId} · Ironwood actions only
              </span>
            </div>
          </div>
        </div>

        {/* Live BSC Testnet (Chain 97) Contract Deployments & On-Chain Smoke Txs */}
        <div style={{ marginTop: '1.75rem' }} data-testid="live-deployments-section">
          <div className="section-head" style={{ marginBottom: '0.9rem' }}>
            <div>
              <p className="zk-section-label" style={{ marginBottom: '0.25rem' }}>
                Live BSC Testnet (Chain 97) Deployments &amp; Smoke Transactions
              </p>
              <p className="section-desc" style={{ margin: 0, fontSize: '0.86rem' }}>
                Deployed on BNB Smart Chain Testnet (chainId 97). All 6/6 Solidity contracts —
                including the unmodified ownerless RISC Zero v3.1.0 Groth16 verifier (
                <code>selector 0xe71e6620</code>) — are verified on Sourcify. All three modes (
                <code>PayerEnforceable</code>, <code>ProofOnly</code>, <code>OpenerTrusted</code>)
                are <strong>LIVE &amp; ACTIVE on Chain 97</strong>: live Order #1 (<code>ProofOnly</code>,
                masked amount <code>M</code>) settled trustlessly via a real Zcash NU8 shielded
                Ironwood payment (<code>0.003 TAZ</code>, block <code>#4,762,302</code>) and an
                RTX 3060 Ti RISC Zero 3.1.0 Groth16 proof (<code>Settled(PaymentProven)</code>).
              </p>
            </div>
            <span className="badge badge--jade">6/6 Contracts Sourcify Verified · NU8 ZK Live</span>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={contractsCaptionId}
            className="table-wrapper"
          >
            <table className="data-table">
              <caption id={contractsCaptionId}>
                Live BSC Testnet (Chain 97) deployed contract addresses and source verification
              </caption>
              <thead>
                <tr>
                  <th scope="col">Contract</th>
                  <th scope="col">Address (BSC Testnet 97)</th>
                  <th scope="col">Verification</th>
                  <th scope="col">Role</th>
                </tr>
              </thead>
              <tbody>
                {LIVE_BSC_TESTNET_CONTRACTS.map((item) => (
                  <tr key={item.address}>
                    <th scope="row">
                      <span className="mono" style={{ fontSize: '0.8rem' }}>
                        {item.name}
                      </span>
                    </th>
                    <td data-label="Address">
                      <a
                        href={`https://testnet.bscscan.com/address/${item.address}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'var(--zcash-amber-bright)' }}
                      >
                        <code style={{ fontSize: '0.74rem', wordBreak: 'break-all' }}>
                          {item.address}
                        </code>
                      </a>
                    </td>
                    <td data-label="Verification">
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

          <div className="scorecard-grid" style={{ marginTop: '0.9rem' }}>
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

        {/* Full Evidence Table from evidence.json */}
        <div style={{ marginTop: '1.75rem' }}>
          <div className="actor-filter-row" role="group" aria-label="Filter evidence by chain">
            {chains.map((chain) => (
              <button
                key={chain}
                type="button"
                className="btn btn--ghost-dark"
                style={{
                  padding: '0.35rem 0.75rem',
                  fontSize: '0.75rem',
                  borderColor: chainFilter === chain ? 'var(--zcash-amber)' : undefined,
                  color: chainFilter === chain ? 'var(--zcash-amber-bright)' : undefined,
                }}
                aria-pressed={chainFilter === chain}
                onClick={() => setChainFilter(chain)}
              >
                {chain === 'all' ? `All Evidence (${evidenceData.length})` : chain}
              </button>
            ))}
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={evidenceCaptionId}
            className="table-wrapper"
          >
            <table className="data-table">
              <caption id={evidenceCaptionId}>
                Live entries loaded directly from repository root evidence.json
              </caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col">Chain</th>
                  <th scope="col">Reference / Txid</th>
                  <th scope="col">Measured Finding</th>
                  <th scope="col">Timestamp (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={`${item.kind}-${item.ref}-${item.at}`}>
                    <th scope="row">
                      <span className="badge badge--amber">{item.kind}</span>
                    </th>
                    <td data-label="Chain">
                      <span className="mono" style={{ fontSize: '0.78rem' }}>
                        {item.chain}
                      </span>
                    </td>
                    <td data-label="Reference">
                      <code style={{ fontSize: '0.74rem', wordBreak: 'break-all' }}>{item.ref}</code>
                    </td>
                    <td data-label="Finding">{item.what}</td>
                    <td data-label="Timestamp">
                      <span className="mono" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
                        {item.at}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
