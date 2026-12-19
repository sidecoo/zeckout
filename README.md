# Zeckout — Shielded ZEC Checkout for BNB Chain

**Track:** Shielded Labs × NoirWallet ("Bringing ZEC to BNB Chain") · BNB Chain Privacy Hackathon  
**Repository:** [https://github.com/sidecoo/zeckout](https://github.com/sidecoo/zeckout)  
**Live Site:** [https://zeckout.sidecoo.com](https://zeckout.sidecoo.com) · **Independent Verifier:** [`verify.html`](https://zeckout.sidecoo.com/verify.html)  
**License:** [MIT](LICENSE) · **Status:** Live on BSC Testnet (Chain 97) & Zcash NU8 Testnet (`0x42E13092`) · Not Externally Audited

Zeckout lets any BNB Chain merchant accept **shielded ZEC** (via **NoirWallet** or any ZIP 321 shielded wallet) and deliver **BEP-20, native BNB, or ERC-721** assets directly on BSC — with **no bridge, no wrapped ZEC, no transparent Zcash address, and no custodian**.

Every escrowed order settles either via fast seller EIP-712 release (`48,954 avg gas`) **or trustlessly by anyone submitting a RISC Zero 3.1.0 Groth16 payment proof against an on-chain Zcash Equihash (200,9) PoW light client on BSC** — live and verified on BSC Testnet (Chain 97).

---

## 1. Target Users & Problem Measured on BSC

### Who Uses Zeckout
- **BNB Chain merchants, API/RPC vendors, and NFT/pass issuers** who want to accept shielded ZEC without operating a centralized custodial bridge or exposing their ZEC treasury.
- **Zcash holders (NoirWallet & ZIP 321 wallets)** who want to purchase BSC assets or credentials without holding BNB gas or exposing their multi-token BSC portfolio through transparent Binance-Peg ZEC.

### Measured ZEC Leakage on BSC Today
Holding or paying with ZEC on BNB Chain today means **Binance-Peg ZEC** (`0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`), a fully transparent BEP-20. Over an 11.1-day window (`2026-12-07` to `2026-12-18`, blocks `137,890,916–140,028,249`, full dataset in [`research/data/binance-peg-zec.md`](research/data/binance-peg-zec.md)):

| Measured Metric (11.1 Days, Public BSC Logs) | Value |
|---|---|
| Public Transfer events / transactions | **499,999** / **371,749** |
| Public ZEC volume exposed | **138,408 ZEC ≈ $89.5M** (63% of 220k total supply at $646.44) |
| Exposed BSC addresses | **6,778** (`1,811` / 26.7% trading directly with 6 verified PancakeSwap pools) |
| Transfers above $1,000 / $10,000 | **5,671** / **792** (max single transfer: 5,000 ZEC) |
| Single ordinary address (`0xcec9…542e`) | 53 ZEC transfers + **224 transfers across 92 other BEP-20 tokens** in 11 days |

---

## 2. Chains, Live Chain-97 Contracts (6/6 Sourcify Verified) & Real NU8 Settlement Txs

Deployer (BSC Testnet, Chain 97): `0x75E18886E41C186D26588b65d7978Bd718302117` · Broadcast records in [`contracts/broadcast/`](contracts/broadcast/).

| Network | Contract / Component | Address | Explorer / Source Verification | Live Status |
|---|---|---|---|---|
| **BSC Mainnet (56)** | Binance-Peg ZEC (baseline leak measurement only) | `0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb` | [BscScan](https://bscscan.com/token/0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb) | Third-party reference |
| **BSC Mainnet (56)** | Zeckout contracts | None — testnets only | — | Out of scope (testnets only) |
| **BSC Testnet (97)** | `ZeckoutOrders` (inherits `ZcashFinalityGate`) | `0x3b25cDec0D652923921B34a9D5Cc261955f2B56b` | [BscScan Testnet](https://testnet.bscscan.com/address/0x3b25cDec0D652923921B34a9D5Cc261955f2B56b) · [Sourcify `exact_match`](https://repo.sourcify.dev/97/0x3b25cDec0D652923921B34a9D5Cc261955f2B56b) | **ALL 3 MODES LIVE & ACTIVE** ([deploy tx](https://testnet.bscscan.com/tx/0xa7ac28def281df0672c52710f589b7f68bc1f30f2a432c2dffec39f3afa2aa3e)); Order #1 settled via real NU8 Groth16 `Settled(PaymentProven)` |
| **BSC Testnet (97)** | `ZcashMaskedPaymentVerifier` (journal v2, NU8 `0x42E13092`) | `0x62c83ED3b162774b414d56e30C81e8640FD93168` | [BscScan Testnet](https://testnet.bscscan.com/address/0x62c83ED3b162774b414d56e30C81e8640FD93168) · [Sourcify `exact_match`](https://repo.sourcify.dev/97/0x62c83ED3b162774b414d56e30C81e8640FD93168) | **ACTIVE** ([deploy tx](https://testnet.bscscan.com/tx/0xab8f4c3cf02ee34668521f2f3540761ecdaedc1d2e6eb03f9260b5014bbeac17)); pins real NU8 masked guest `imageId 0x738bfeae…de1e`, selector `0xe71e6620` |
| **BSC Testnet (97)** | `ZcashPaymentVerifier` (journal v1, NU8 `0x42E13092`) | `0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3` | [BscScan Testnet](https://testnet.bscscan.com/address/0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3) · [Sourcify `exact_match`](https://repo.sourcify.dev/97/0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3) | **LIVE & PROVEN** ([deploy tx](https://testnet.bscscan.com/tx/0x526fa850c4f778638c8dd3edb7dd88e3606aeb265f2df264af781b8933d9f49d)); pins real NU8 plain guest `imageId 0xf3ccc7f7…6c7d`, selector `0xe71e6620`; live Order #2 proven ([`0xbec60bb1…50416`](https://testnet.bscscan.com/tx/0xbec60bb102e6c126f3b089afe772fda872d7f251bd8780028942ba2ad3150416), `349,748 gas`) & kept `Pending` |
| **BSC Testnet (97)** | `ZcashHeaderRelay` (NU8 checkpoint `#4,762,290`) | `0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0` | [BscScan Testnet](https://testnet.bscscan.com/address/0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0) · [Sourcify `match`](https://repo.sourcify.dev/97/0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0) | **LIVE** ([deploy tx](https://testnet.bscscan.com/tx/0x9975a170ef3456eb5e4a095da9ebdd4e2a6a9196c9e9898fe019b62bab7b4dc8)); 18 real consecutive NU8 blocks relayed to tip `#4,762,308` (`chainWork 2,467,727`) |
| **BSC Testnet (97)** | `ZcashEquihash` (Equihash 200,9 via `0x09` BLAKE2b) | `0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4` | [BscScan Testnet](https://testnet.bscscan.com/address/0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4) · [Sourcify `match`](https://repo.sourcify.dev/97/0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4) | **LIVE** ([deploy tx](https://testnet.bscscan.com/tx/0x65b380809647bb2a2e048ecc226d754416e38c5183b856c61955686cc1021aa0)) |
| **BSC Testnet (97)** | `RiscZeroGroth16Verifier` (official unmodified v3.1.0, `0xe71e6620`) | `0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6` | [BscScan Testnet](https://testnet.bscscan.com/address/0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6) · [Sourcify `exact_match`](https://repo.sourcify.dev/97/0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6) | **LIVE, OWNERLESS, ZERO ADMIN KEYS** ([deploy tx](https://testnet.bscscan.com/tx/0xf969be1dec9a14f72307071706678d3c85685ddddd1579e0cf60e5100b608ed1), `1,179,967 gas`); redeploy-on-bug policy matches `no owner, no pause` invariant |
| **Zcash NU8 Testnet** | Branch `0x42E13092` (`testnet.zec.rocks:443`) | Disposable demo receiver | Voluntarily disclosed in [`evidence.json`](evidence.json) | Live NU8 Ironwood payments at `#4,758,582` (`0.125 TAZ`), `#4,762,302` (`0.003 TAZ` Order #1), `#4,762,305` (`0.002 TAZ` Order #2) |

### Live End-to-End Trustless NU8 Settlement Trail (BSC Testnet, Chain 97)

| Step | Action | Chain-97 Tx Hash | Measured Gas / Result |
|---|---|---|---|
| 1 | `ZeckoutOrders.open` (Order #1 · `ProofOnly` · Masked `M = 12259966637501236319`) | [`0xeb75756c…ddf495`](https://testnet.bscscan.com/tx/0xeb75756c2d3e2d6ebb9c1893fedc21f3fb8c92e09a0c57b3efcc05fcb0ddf495) | Escrowed `0.0001 tBNB` (`orderId 0x9c88a1c3…bf213`) |
| 2 | Real Zcash NU8 Shielded Ironwood Payment (`0.003 TAZ`) | Mined at Zcash NU8 `#4,762,302` (anchor `#4,762,303`) | Zero Zcash txid, address, or plaintext amount written to BSC |
| 3 | `ZcashHeaderRelay.submitHeaders` (`#4,762,291..4,762,308`, 18 real NU8 blocks) | [`0x4e0ae530…25db8`](https://testnet.bscscan.com/tx/0x4e0ae530f1ece4a3423685c4fc5150d8fc51fb61017cba5a895667f5cf725db8) … [`0x7b253512…25e33d`](https://testnet.bscscan.com/tx/0x7b25351265b1661f4db2b1fb78daef64dc02d5d60615887107bd807dff25e33d) | Verified Equihash (200,9) + BLAKE2b `0x09` on-chain (`chainWork 2,467,727`) |
| 4 | `ZeckoutOrders.prove` (RISC Zero 3.1.0 Groth16 `0xe71e6620`, masked journal v2) | [`0xb52eb213…687bccf`](https://testnet.bscscan.com/tx/0xb52eb21328f447a144c0e0d45bb2223189a13ebb62e93e554ab660402687bccf) | **`349,890 gas`** · Verified real RTX 3060 Ti NU8 proof & locked order `Pending` |
| 5 | `ZeckoutOrders.finalize` → **`Settled(PaymentProven)`** | [`0x51988c39…d2d2a7`](https://testnet.bscscan.com/tx/0x51988c39d77da45701b41594048e092b038bbc700c479fd2b6ed6614c6d2d2a7) | **`91,475 gas`** · Delivered `0.0001 tBNB` to payee `0x2222…b07e` |
| 6 | `ZeckoutOrders.prove` (Order #2 · Plain NU8 `0.002 TAZ` · kept `Pending`) | [`0xbec60bb1…50416`](https://testnet.bscscan.com/tx/0xbec60bb102e6c126f3b089afe772fda872d7f251bd8780028942ba2ad3150416) | **`349,748 gas`** · Verified real plain NU8 proof (`0xf3ccc7f7…6c7d`); locks seller `refund()` with `SettlementIsPending` (`0x8d4c50e5`) |

*Live Chain-97 deployment parameters on `ZeckoutOrders` (`0x3b25cD…B56b`) are tuned for testnet demo speed: `minWork = 200,000` (~2 real NU8 testnet blocks), `finalizeDepth = 2`, `finalizeDelay = 30s`, `proveGrace = 24h`, `stallGrace = 24h` (vs. `DeployZeckout.s.sol` defaults `1,000,000 / 6 / 150s`). Judges can probe all 5 cryptographic layers directly via read-only `eth_call` (zero wallet needed) inside the **Live Chain-97 5-Layer Attack Lab**; each probe asserts the exact expected Solidity custom error selector.*

---

## 3. What Is Private vs. What Remains Public

Full actor-by-actor matrix (6 actors × 11 facts, cell-aligned with the live web Privacy Inspector): [`THREAT-MODEL.md`](THREAT-MODEL.md) §1 and [`visibility.json`](visibility.json).

- **Protected (Private):**
  - Payer's Zcash address, shielded balance, and spend history (never revealed by a shielded Ironwood note).
  - Opener's Zcash receiver for each order (only `keccak256(salt32 || receiver43)` is stored on BSC; fresh ZIP 32 account index `uint31(keccak256(orderId))` per order).
  - Which Zcash transaction paid which BSC order (zero Zcash txids, addresses, or viewing keys ever touch BSC).
  - ZEC payment amount in masked mode (`M = (Z + R) mod 2^64`, uniform without the 32-byte secret salt).
- **Remains Public (Out of Scope to Hide):**
  - BSC order existence, escrowed BSC asset and amount, opener/payee/gas-payer BSC addresses (a fresh payee BSC address is recommended), order timestamps, `paymentRef`, `settlementKind`, and proof anchor header.
  - Public Zcash transaction existence and timing on Zcash; `lightwalletd` observes raw txid fetches; plain-mode orders (`masked = false`) publish the minimum zatoshi threshold.

### Three Settlement Trust Modes (All Active on Chain 97)

| Mode | Settles By | What the Buyer Must Trust | Chain-97 Live Status |
|---|---|---|---|
| **`PayerEnforceable`** (default) | Seller EIP-712 release (while `Open`) **OR** anyone's Groth16 `prove() -> finalize()` | Nothing about the seller once paid before the safe cutoff; Zcash PoW, RISC Zero 3.1.0, header relay. Once `Pending`, seller cannot front-run `finalize()` (`ZK-RT-05`). | **LIVE & ACTIVE on Chain 97** |
| **`ProofOnly`** (`releaseAllowed = false`) | Groth16 `prove() -> finalize()` only | Same as `PayerEnforceable`; seller cannot release early or censor. | **LIVE & ACTIVE on Chain 97** (Order #1 settled `PaymentProven`) |
| **`OpenerTrusted`** | Seller release only | Seller honesty (requires EOA or receiving-capable payee). | **LIVE & ACTIVE on Chain 97** |

---

## 4. Verified Engineering Scorecard & Security Audit

All figures trace directly to [`evidence.json`](evidence.json), [`docs/verify/CORE-SDK-VERIFY.md`](docs/verify/CORE-SDK-VERIFY.md), and [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md):

| Suite / Benchmark | Result | Details |
|---|---|---|
| **Foundry Contracts** (`contracts/`) | **24/24 local + 5/5 BSC fork = 29/29** | 23 unit/fuzz/adversarial tests + 1 invariant suite (4 invariants, 2,048 calls, 0 reverts) + 5 BSC Testnet fork tests including live v2 Chain-97 NU8 Groth16 & replay assertions |
| **Mutation Testing** (`contracts/scripts/run-mutations.py`) | **5/5 KILLED (100%)** | `ProofOnly` bypass, EIP-712 expiry, masked `M` exact check, anchor deadline, pending refund lock |
| **Slither Static Analysis** | **0 genuine vulns** | Zero genuine findings across Zeckout contracts |
| **Independent Red-Team -> Hardening** | **Gate-4/5 + v2 Opus 5.5 Red-Team Fixed** | Full remediation in [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md), including pinned top-level `https://zeckout.sidecoo.com/verify.html#` (`public/_headers` sets `X-Frame-Options: DENY` on Cloudflare Pages / Netlify hosts), order-bound Rust CLI watcher verification, and path-stripped WASM |
| **Live Chain-97 NU8 `prove()` / `finalize()` Gas** | **`349,890` / `91,475` gas** | Real Zcash NU8 masked payment verified by ownerless RISC Zero 3.1.0 (`0xe71e6620`) + `ZcashHeaderRelay` on BSC Testnet; BLAKE2b F (`0x09`) `4,398 gas` |
| **TypeScript SDK + Rust/WASM UIVK** (`packages/sdk/`, `prover/uivk-wasm/`) | **19/19 PASS** | `tsc --noEmit` 0 errors; bundled 70KB `orchard 0.17` Rust/WASM Pallas UIVK deriver (`pk_d = [ivk] * DiversifyHash(d)`), fail-closed A3 gate, immutable `verifiedSnapshot`, live clock expiry, strict ZIP 316/321 |
| **Watcher & Keeper** (`services/watcher/`) | **9/9 PASS** | `tsc --noEmit` 0 errors; native Rust `seam verify-witness` CLI delegation (`createSeamCliTxBindingVerifier`, identical Rust statement as zkVM guest), relay finality + Merkle + `blockCommitments`, atomic JSON store, at-most-once EIP-712 signer |
| **Web Storefront, `verify.html` & `<zeckout-checkout>`** (`apps/web/`) | **13/13 PASS** | `tsc --noEmit` 0 errors; real WASM UIVK in checkout, downloadable `.zeckout-receipt.json`, independent `verify.html#`, live 5-layer Chain-97 `eth_call` attack lab, standalone `dist/zeckout-element.js`, 0 external CDN |

---

## 5. Known Limitations, Trust Assumptions & Honest Operational Requirements

- **Prover Hardware Requirement (No Browser-Side zkVM Claim):** Generating a RISC Zero 3.1.0 Groth16 proof for emergency force-settlement (`prove()`) requires an NVIDIA GPU (CUDA) or delegated prover running `seam prove` + Docker/CUDA Groth16 wrap (our real NU8 masked Order #1 proof ran 69.47M cycles / 265 `po2=18` segments on a local RTX 3060 Ti in ~52 min STARK + ~7.8 min Docker Groth16 wrap because `orchard 0.17` requires `pasta_curves 0.6.4`, bypassing Seam's older `0.6.1` zkVM accelerator patch; rebasing that patch cuts cycle count ~5–8×). Normal merchant-online checkouts require **zero GPU** (48k gas EIP-712 release).
- **Ownerless Verifier Policy:** `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`) is deployed directly without an upgradeable admin router, preserving Zeckout's `no owner, no pause, no upgrade` guarantee. If a future RISC Zero vulnerability is disclosed, new orders migrate to a freshly deployed verifier contract (redeploy-on-bug policy).
- **Testnet Security & Relay Feeding:** Testnet proof of work provides no economic security; contracts have not yet undergone a paid external audit. Proven Zcash anchors remain permanently readable on `ZcashHeaderRelay.bestChain` even when the testnet header feeder is idle.
- **Third-Party Dependencies & Licenses:**
  - Seam (MIT, upgraded in-house to Zcash NU8 `0x42E13092` / `zcash_primitives 0.32.1` / `orchard 0.17.0` / `TxVersion::V7` + `PoolType::PqTransparent` fix — upstream PR branch prepared)
  - RISC Zero Ethereum Contracts `v3.1.0` (`Apache-2.0`, unmodified vendored source in `contracts/src/risc0/`)
  - OpenZeppelin Contracts `5.7.0` (`MIT`)
  - `@rhea-finance/zcash-wallet-adapter@0.2.12` (`NoirZcashWalletAdapter`; upstream npm package currently declares no explicit `license` field)
  - `viem`, `@noble/hashes`, `qrcode`, `react`, `vite`, `vitest`, `Foundry` (MIT / Apache-2.0)
- **Voluntary Demo Disclosure (SPEC G16):** The Zcash testnet demo payment records in [`evidence.json`](evidence.json) belong to a disposable demo wallet disclosed voluntarily so judges can audit the end-to-end flow; real Zeckout orders never reveal Zcash txids on BSC.

---

## 6. Drop-In Merchant Integration (8 Lines)

Build the standalone Web Component bundle with `cd apps/web && npm run build` (outputs `dist/index.html`, `dist/verify.html`, and `dist/zeckout-element.js`), pre-wired to live v2 Chain-97 `ZeckoutOrders` (`0x3b25cDec0D652923921B34a9D5Cc261955f2B56b`):

```html
<script type="module" src="./zeckout-element.js"></script>
<zeckout-checkout
  product-id="bep20-quota"
  mode="PayerEnforceable"
  data-chain-id="97"
  data-contract="0x3b25cDec0D652923921B34a9D5Cc261955f2B56b"
  data-zcash-network="testnet"
></zeckout-checkout>
```

---

## 7. Reproduce & Verify Locally

### Prerequisites
- **Node.js:** `>= 22` (tested on `v24.22.1`) & `npm >= 11`
- **Foundry:** `forge >= 1.8.6` (`solc 0.8.28`, EVM `cancun`)
- **Python:** `>= 3.10` (for `contracts/scripts/run-mutations.py`)
- **Optional (rebuilding WASM / zkVM):** Rust `1.99+` with `wasm32-unknown-unknown`, RISC Zero `rzup` (`3.1.0`), CUDA 12.8 + Docker

### Commands

```bash
# 1. Smart contracts (24/24 local + 5/5 mutation kill rate + 5/5 live Chain-97 fork tests)
cd contracts
forge test --no-match-path "test/*Fork*.t.sol" -vv
python scripts/run-mutations.py
forge test --match-contract BscTestnetForkTest --fork-url https://bsc-testnet-rpc.publicnode.com -vv

# 2. TypeScript SDK (19/19 incl. real orchard 0.17 WASM) & Watcher (9/9 incl. seam CLI verifier)
cd ..
npm install
npm run typecheck
npm run build
npm test

# 3. Web storefront, independent verify.html, live 5-layer Chain-97 lab & <zeckout-checkout> (13/13)
cd apps/web
npm install
npm run typecheck
npm test
npm run build
npm run preview
```

---

## 8. Repository Map

- [`contracts/`](contracts/) — `ZeckoutOrders.sol`, `ZcashFinalityGate.sol`, `ZcashPaymentVerifier.sol`, `ZcashMaskedPaymentVerifier.sol`, `relay/ZcashHeaderRelay.sol` + `ZcashEquihash.sol` + `ZcashPow.sol`, unmodified `risc0/` v3.1.0 Groth16 verifier (`0xe71e6620`), deploy scripts (`DeployRisc0Verifier310.s.sol`, `DeployRelay.s.sol`, `DeployZeckout.s.sol`), NU8 checkpoint config (`config/testnet-checkpoint-nu8-v2.json`), broadcast logs (`broadcast/*/97/`), Foundry unit/invariant/fork tests, and mutation harness.
- [`prover/uivk-wasm/`](prover/uivk-wasm/) — Pure Rust `orchard 0.17` `wasm32-unknown-unknown` crate (70 KB) performing real Pallas curve `pk_d = [ivk] * DiversifyHash(d)` derivation with zero CDN fetches.
- [`packages/sdk/`](packages/sdk/) — `@zeckout/sdk`: embedded `orchard 0.17` WASM UIVK deriver (`createWasmUivkDeriver`), strict ZIP 316 Bech32m + F4Jumble Orchard-only UA/UIVK parser, 64-bit amount masking (`M = (Z + R) mod 2^64`), fail-closed A3 verifier, immutable `verifiedSnapshot`, live-clock `ZeckoutNoirClient`, and hardened ZIP 321 fallback.
- [`services/watcher/`](services/watcher/) — `@zeckout/watcher`: native Rust `seam verify-witness` CLI delegation (`createSeamCliTxBindingVerifier`), relay-header finality + Merkle + ZIP 244/248 `blockCommitments`, atomic JSON store, at-most-once EIP-712 signer, deduplicating keeper, and allowlist redaction.
- [`apps/web/`](apps/web/) — Static Vite + React + TypeScript storefront, top-level independent [`verify.html`](apps/web/verify.html) (fragment-only `#<base64url>` + `.zeckout-receipt.json` + `X-Frame-Options: DENY`), Live 5-Layer Chain-97 `eth_call` Attack Lab, standalone `<zeckout-checkout>` Shadow DOM element (`dist/zeckout-element.js`), Privacy Inspector (`visibility.json` + Binance-Peg ZEC leak charts), and Verification Ledger (`evidence.json`).
- [`docs/SPEC.md`](docs/SPEC.md) · [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json) · [`evidence.json`](evidence.json) · [`docs/verify/CORE-SDK-VERIFY.md`](docs/verify/CORE-SDK-VERIFY.md) · [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) · [`LICENSE`](LICENSE)
