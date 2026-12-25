import { useState } from 'react';
import { EmbedAndEvidence } from './components/EmbedAndEvidence.js';
import { ZeckoutMark } from './components/Icons.js';
import { PrivacyInspector } from './components/PrivacyInspector.js';
import { Storefront } from './components/Storefront.js';
import { WatcherOffLab } from './components/WatcherOffLab.js';
import { MEASURED_BENCHMARKS } from './data/projectData.js';

const NAV_ITEMS = [
  { id: 'storefront', label: '01 Storefront' },
  { id: 'watcher-off', label: '02 Watcher-Off Lab' },
  { id: 'privacy', label: '03 Privacy Inspector' },
  { id: 'evidence', label: '04 Embed & Evidence' },
] as const;

export function App() {
  const [activeNav, setActiveNav] = useState<string>('storefront');

  return (
    <div>
      <header className="site-header">
        <div className="container site-header__bar">
          <a href="#storefront" className="brand-lockup" onClick={() => setActiveNav('storefront')}>
            <ZeckoutMark size={30} />
            <div>
              <span className="brand-name">Zeckout</span>
              <span className="brand-sub">Shielded ZEC × BNB Chain</span>
            </div>
          </a>

          <nav className="primary-nav" aria-label="Primary">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={activeNav === item.id ? 'page' : undefined}
                onClick={() => setActiveNav(item.id)}
              >
                {item.label}
              </a>
            ))}
            <a href="./judges" data-testid="judges-link-header">
              Judge Desk ↗
            </a>
            <a
              href="https://github.com/sidecoo/zeckout"
              target="_blank"
              rel="noreferrer"
              data-testid="repo-link-header"
            >
              GitHub Repo ↗
            </a>
            <a
              href="https://youtu.be/s3_mptdgynQ"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="demo-video-link-header"
            >
              Demo Video ↗
            </a>
          </nav>

          <span className="network-pill" aria-label="Active testnet networks">
            <span className="network-pill__dot" />
            BSC 97 · Zcash NU8 {MEASURED_BENCHMARKS.nu8BranchId}
          </span>
        </div>
      </header>

      <main>
        <section className="hero-band" aria-labelledby="hero-heading">
          <div className="container hero-grid">
            <div>
              <span className="eyebrow">
                Shielded Labs × NoirWallet · BNB Chain Privacy Track · Escrow Testnet Only
              </span>
              <h1 id="hero-heading" className="hero-title">
                Accept Shielded ZEC on BNB Chain.
              </h1>
              <p className="hero-lead">
                Accept shielded ZEC on BNB Chain — no bridge, no custodian; merchants receive BNB
                or USDT. Your Zcash sender, note, and recipient stay shielded on Zcash, while
                settlement on BSC is backed by an on-chain Zcash Equihash light client and RISC Zero
                Groth16 proofs.
              </p>
              <div className="hero-actions">
                <a
                  href="#storefront"
                  className="btn btn--amber"
                  onClick={() => setActiveNav('storefront')}
                >
                  Try Live &lt;zeckout-checkout&gt;
                </a>
                <a href="./judges" className="btn btn--ghost-dark" data-testid="judges-cta-hero">
                  30-Second Judge Desk &amp; Replay ↗
                </a>
                <a
                  href="#watcher-off"
                  className="btn btn--ghost-dark"
                  onClick={() => setActiveNav('watcher-off')}
                >
                  Run Watcher-Off Force-Settle Lab
                </a>
              </div>
            </div>

            <aside className="hero-telemetry" aria-label="Plain-language flow and privacy scope">
              <div className="hero-telemetry__header">
                <span>How It Works in 10 Seconds</span>
                <span className="badge badge--jade">NU8 Groth16 3.1.0 Live on Chain 97</span>
              </div>
              <div className="telemetry-grid">
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">1. Merchant Locks Payout</span>
                  <span className="telemetry-cell__value telemetry-cell__value--amber">
                    BNB / USDT / NFT
                  </span>
                  <span className="telemetry-cell__sub">
                    Escrowed on BSC with only a salted hash of a fresh ZEC receiver
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">2. Buyer Pays Shielded ZEC</span>
                  <span className="telemetry-cell__value telemetry-cell__value--jade">
                    100% Orchard UA
                  </span>
                  <span className="telemetry-cell__sub">
                    NoirWallet or ZIP 321 — zero transparent t-addr, zero bridge
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">3. Trustless BSC Delivery</span>
                  <span className="telemetry-cell__value">Fast or ZK Proof</span>
                  <span className="telemetry-cell__sub">
                    Instant merchant release, or anyone proves payment on-chain
                  </span>
                </div>
                <div className="telemetry-cell">
                  <span className="telemetry-cell__label">Honest Privacy Boundary</span>
                  <span className="telemetry-cell__value">ZEC Hidden</span>
                  <span className="telemetry-cell__sub">
                    ZEC sender, note &amp; receiver hidden; BSC asset &amp; amount public
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        <Storefront />
        <WatcherOffLab />
        <PrivacyInspector />
        <EmbedAndEvidence />
      </main>

      <footer className="site-footer">
        <div className="container footer-grid">
          <div>
            <h2 className="footer-heading">Honesty Labels &amp; Deployment Scope (SPEC §12)</h2>
            <p style={{ margin: '0 0 0.65rem' }}>
              Escrow contracts remain testnet-only (BSC Testnet chainId 97 &amp; Zcash NU8 testnet
              branch <code>{MEASURED_BENCHMARKS.nu8BranchId}</code>) and are not externally audited.
              NoirWallet integration is verified live through the NoirWallet v2.3.1 payment request
              &amp; transaction review screen (upstream NoirWallet testnet RPC returned 503 during
              2026-12-25 broadcast testing; Chain-97 Order #1 &amp; #2 Groth16 proofs settled from
              real Zcash NU8 transactions).
            </p>
            <p style={{ margin: 0 }}>
              Self-operated demo stack: watcher (delegating native witness checks to Rust{' '}
              <code>seam verify-witness</code>), header relay feeder, local RTX 3060 Ti prover
              (force-settle proving requires an NVIDIA GPU or delegated prover; zero browser-side
              zkVM proving), immutable ownerless RISC Zero v3.1.0 Groth16 verifier (
              <code>0xe71e6620</code>, zero admin/pause key — redeploy-on-bug policy), and demo
              storefront + independent <code>verify.html</code> page. Third-party components: Seam
              upgraded to NU8 (MIT), RISC Zero v3.1.0, and{' '}
              <code>@rhea-finance/zcash-wallet-adapter</code> (NoirWallet, license undeclared in npm
              package metadata).
            </p>
          </div>
          <div>
            <h2 className="footer-heading">Project Links, Out-of-Scope &amp; Disclosure Notice</h2>
            <ul className="footer-list">
              <li>
                Repository:{' '}
                <a
                  href="https://github.com/sidecoo/zeckout"
                  target="_blank"
                  rel="noreferrer"
                  data-testid="repo-link-footer"
                >
                  https://github.com/sidecoo/zeckout
                </a>{' '}
                · Live Site:{' '}
                <a href="https://zeckout.sidecoo.com" target="_blank" rel="noreferrer">
                  https://zeckout.sidecoo.com
                </a>{' '}
                · <a href="./judges">Judge Desk</a> · <a href="./llms.txt">llms.txt</a> · Demo Video:{' '}
                <a href="https://youtu.be/s3_mptdgynQ" target="_blank" rel="noopener noreferrer">
                  https://youtu.be/s3_mptdgynQ
                </a>{' '}
                · License: MIT
              </li>
              <li>
                BSC order existence, escrowed BSC asset/amount, and BSC opener/payee addresses
                remain public; buyers are advised to use a fresh payee address.
              </li>
              <li>
                Day-1 demo Zcash txid in <code>evidence.json</code> belongs to a disposable demo
                account and is voluntarily disclosed for judge verification (SPEC G16).
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
