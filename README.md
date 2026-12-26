# Zeckout — Shielded ZEC Checkout for BNB Chain

**Track:** Shielded Labs × NoirWallet ("Bringing ZEC to BNB Chain") · BNB Chain Privacy Hackathon  
**Repository:** [https://github.com/sidecoo/zeckout](https://github.com/sidecoo/zeckout) · **CI:** [![CI](https://github.com/sidecoo/zeckout/actions/workflows/ci.yml/badge.svg)](https://github.com/sidecoo/zeckout/actions/workflows/ci.yml)  
**Live Site:** [https://zeckout.sidecoo.com](https://zeckout.sidecoo.com) · **30s Judge Desk:** [`/judges`](https://zeckout.sidecoo.com/judges) · **Independent Verifier:** [`verify.html`](https://zeckout.sidecoo.com/verify.html) · **LLMs Index:** [`/llms.txt`](https://zeckout.sidecoo.com/llms.txt) · **Demo Video:** [https://youtu.be/epFY5_oIC2o](https://youtu.be/epFY5_oIC2o)  
**License:** [MIT](LICENSE) · **Status:** Zero-Custody Zcash Mainnet NU8 Light Client Live on BSC Mainnet (Chain 56, 2/2 Sourcify) · Escrow Live on BSC Testnet (Chain 97, 6/6 Sourcify) · Not Externally Audited

**Accept shielded ZEC on BNB Chain — no bridge, no custodian; merchants receive BNB or USDT (or any BEP-20 / ERC-721).**

A merchant locks the BSC payout inside an immutable escrow contract with only a salted commitment to a fresh per-order Zcash Orchard address. The buyer pays shielded ZEC from NoirWallet or any ZIP 321 wallet and receives the BSC asset via fast merchant release — or, if the merchant goes offline, anyone can trustlessly prove the shielded Zcash payment on BSC with a RISC Zero 3.1.0 Groth16 proof against an on-chain Zcash Equihash (200,9) PoW light client.

> **Honesty & Scope:** Shielded ZEC sender, note, and recipient stay hidden on Zcash; BSC order existence, escrowed BSC settlement asset & amount, and BSC addresses remain public. NoirWallet integration is **proven end-to-end live with official SHA-256-verified NoirWallet `v2.3.1` on Chain 97 (Order #4)**: real `zcash_sendTransaction` shielded broadcast (`0.001 TAZ` + `seam1:` memo) → Zcash NU8 Testnet confirmation at block `#4,785,097` (`v6` Overwintered, `9,166 B`, `0x42E13092`, natively accepted by `seam verify-witness`) → Chain-97 `ZeckoutOrders.release()` → `Settled(ReceiverReleased)` (`0x04f2282d…e31a`). Trustless Groth16 force-settlement is proven live via Order #1 (`ProofOnly`) and Order #2 (`PayerEnforceable`).

> **30-Second Zero-Wallet Judge Audit:** Open [`/judges`](https://zeckout.sidecoo.com/judges) for 1-click live checks + a 15-second Order #1 replay, or run **`npm run verify:live`** (zero wallet, zero private key) to independently verify all 6/6 Chain-97 Sourcify contracts, 18 consecutive NU8 Equihash headers, live Order #1 `Settled(PaymentProven)` + Groth16 tamper revert (`0x439cc0cd`) + v3 `8.62×` ABI journal parity, live Order #2 `Pending` refund lock (`0x8d4c50e5`), Order #3 replay defense (`0x0a85dcc5`), and live Shielded Labs **Zero-Indexer v0.2.0** dual-source consensus (`zero.zec.rocks` + `shield.fastz.cash`).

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
| **BSC Mainnet (56)** | Zero-Custody Zcash Mainnet NU8 Light Client (`ZcashEquihash` + `ZcashHeaderRelay`, $0 user funds held) | [`0x0476a9ff…64d4`](https://bscscan.com/address/0x0476a9ff0108d5c92fb829a3735e80620a3064d4) · [`0xcf9249ea…f1ab`](https://bscscan.com/address/0xcf9249ea662cab371181fdc226b076b041c6f1ab) | [Sourcify `match` (Equihash)](https://repo.sourcify.dev/56/0x0476a9ff0108d5c92fb829a3735e80620a3064d4) · [Sourcify `match` (Relay)](https://repo.sourcify.dev/56/0xcf9249ea662cab371181fdc226b076b041c6f1ab) · [`evidence/mainnet-lightclient.json`](evidence/mainnet-lightclient.json) | **LIVE ON BSC MAINNET (Chain 56)** — 4 real consecutive Zcash Mainnet NU8 headers `#3,715,018..#3,715,021` verified on-chain ([`submitHeaders` tx](https://bscscan.com/tx/0x92c226ebc2577417127278ace276ffbd80b59ab1b12e1b1ebc57ee500fd891bc), `2,268,670 gas`, `chainWork 4,050,883,536,172`, total deploy+relay `0.000285 BNB`); escrow (`ZeckoutOrders`) remains testnet-only until externally audited |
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
| 7 | `ZeckoutOrders.open` (Order #4 · `PayerEnforceable` · **Live NoirWallet v2.3.1 E2E**) | [`0xffe7d9e7…a5c7`](https://testnet.bscscan.com/tx/0xffe7d9e7138ab358ded376c817d6116d57fd46e6e5ec7b961dbd64f44231a5c7) | Escrowed `0.0001 tBNB` (`orderId 0xc0083f2e…8b05`, `paymentRef 0x5cf7b985…99dd6`, `100,000 zat` / `0.001 TAZ`) |
| 8 | **Real NoirWallet `v2.3.1` Shielded Broadcast** (`0.001 TAZ` + `seam1:5cf7b985…`) | Mined at Zcash NU8 `#4,785,097` (txid `8514cf4c…724`, voluntarily disclosed demo) | `v6` Overwintered `9,166 B` NU8 (`0x42E13092`); merchant UFVK trial decryption + `seam verify-witness` **`ok: true`** (anchor `#4,785,098`) |
| 9 | `ZeckoutOrders.release` (Order #4 → **`Settled(ReceiverReleased)`**) | [`0x04f2282d…e31a`](https://testnet.bscscan.com/tx/0x04f2282dab6d7e38b001465ef3c048ce951b95871e2065d7055aae105cc4e31a) | **`57,106 gas`** · Delivered `0.0001 tBNB` to payee `0x2222…b07e` (full 3-leg NoirWallet v2.3.1 → Zcash NU8 → BSC 97 E2E) |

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

## 4. Verified Engineering Scorecard, v3 Upgrades & Security Audit

All figures trace directly to [`evidence.json`](evidence.json), [`docs/ZKVM-ACCELERATION.md`](docs/ZKVM-ACCELERATION.md), [`docs/FLYCLIENT-AND-COMPARISON.md`](docs/FLYCLIENT-AND-COMPARISON.md), [`docs/verify/CORE-SDK-VERIFY.md`](docs/verify/CORE-SDK-VERIFY.md), and [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md):

| Suite / Benchmark | Result | Details |
|---|---|---|
| **Zero-Wallet Live Chain Audit** (`npm run verify:live`) | **28/28 PASS** | Live Chain-97 6/6 Sourcify + bytecode, dual verifier wiring, 18 consecutive NU8 Equihash headers (`#4,762,290..#4,762,308`), live Order #1 `Settled(PaymentProven)` + Groth16 + exact revert selectors (`0x439cc0cd`, `0x8d4c50e5`, `0x0a85dcc5`), v3 `8.62×` ABI journal parity, **live Order #4 NoirWallet v2.3.1 `Settled(ReceiverReleased)`**, live Zero-Indexer v0.2.0 consensus, **+ live BSC Mainnet (Chain 56) Zcash Mainnet NU8 Light Client (`0xcf9249ea…f1ab`, Sourcify `match`, 4 real headers `#3,715,018..#3,715,021`, tamper revert `0xb132f215`)** |
| **Foundry Contracts** (`contracts/`) | **31/31 local + 5/5 BSC fork = 36/36** | 23 `ZeckoutOrders` tests + **7 `ZeckoutPayable.sol` merchant hook tests** (strict `opener == address(this)` anti-spoofing, push within 100k stipend + pull fallback) + 1 invariant suite (4 invariants, 2,048 calls, 0 reverts) + 5 BSC Testnet fork tests |
| **Mutation Testing** (`contracts/scripts/run-mutations.py`) | **5/5 KILLED (100%)** | `ProofOnly` bypass, EIP-712 expiry, masked `M` exact check, anchor deadline, pending refund lock |
| **Slither Static Analysis** | **0 genuine vulns** | Zero genuine findings across Zeckout contracts |
| **v3 zkVM `pasta_curves 0.6.4` Acceleration** (`prover/pasta-curves-0.6.4-zkvm/`) | **`8.62×` faster (`51.9m -> 6.02m`)** | Rebased `risc0-bigint2` (`1.4.14` in bench lock) onto `pasta_curves 0.6.4` (136/136 native Rust tests pass); real Order #1 NU8 witness cut from `69,468,160` padded `po2=18` prover cycles (`265` segs, `3,111.6s`) to **`21,495,808` padded `po2=18` prover cycles (`82` segs = `3.23×` fewer prover cycles, `16,341,422` user cycles) / `360.9s` on RTX 3060 Ti**; byte-for-byte identical ABI journal; v2 Chain-97 `imageId`s preserved untouched |
| **Zero-Indexer v0.2.0 Same-Height Consensus** | **Live gRPC-Web Verified** | Cross-verifies Shielded Labs' `https://zero.zec.rocks` (`ECC LightWalletD + Zebra 8.0.0`) and `https://shield.fastz.cash` (`Ztreamer + Zakura 1.10.0`) via `GetBlock(minHeight)` same-height `hash` + `prevHash` comparison in SDK, Watcher (`ZeckoutWatcherConfig.zeroIndexerGuard`), CLI audit, and Web UI — fails closed on duplicate URLs, missing trailers, branch mismatch, or 1-block-offset split-view `BLOCK_HASH_CONFLICT` |
| **TypeScript SDK + ZIP-316 + Rust/WASM UIVK** (`packages/sdk/`) | **29/29 PASS (incl. 60/60 ZIP-316 vectors)** | `tsc --noEmit` 0 errors; `@rhea-finance/zcash-wallet-adapter@0.2.14` (`window.noirwallet.zcash` + `noirwallet#initialized` auto-discovery); `stripTransparentReceivers()` & `stripToOrchardOnlyUa()` verified across **60/60 official Zcash ZIP-316 mainnet test vectors** + synthetic testnet P2SH/edge tests; bundled 70 KB `orchard 0.17` Rust/WASM Pallas UIVK deriver; Zero-Indexer v0.2.0 client |
| **Watcher & Keeper** (`services/watcher/`) | **13/13 PASS** | `tsc --noEmit` 0 errors; `ZeckoutWatcherConfig.zeroIndexerGuard` enforcing same-height dual-source tip & network match; native Rust `seam verify-witness` CLI delegation (`createSeamCliTxBindingVerifier`); relay finality + Merkle + `blockCommitments`; atomic JSON store |
| **Web Storefront, `/judges`, `verify.html`, `/llms.txt` & `<zeckout-checkout>`** (`apps/web/`) | **Vitest PASS + NoirWallet `v2.3.1` Broadcast E2E Verified** | `tsc --noEmit` 0 errors; verified end-to-end live with official SHA-256-verified **NoirWallet `v2.3.1`** Chrome extension on `https://zeckout.sidecoo.com/` (`NoirWallet Adapter 0.2.14`, real `zcash_sendTransaction` shielded broadcast `8514cf4c…724` confirmed at Zcash NU8 `#4,785,097`, verified by merchant UFVK + `seam verify-witness`, and settled on Chain 97 Order #4 via `0x04f2282d…e31a`); dedicated `/judges` 1-click Run All + 15-second Order #1 replay + "Try to Trace Order #1"; independent `verify.html#` with per-order **UIVK Selective Audit Export (JSON + Formula-Safe CSV)**; plain-text `/llms.txt`; **0-BNB New Wallet Gas Funding** (`NativeBNB`) preset; live Zero-Indexer v0.2.0 verifier; ZIP-316 sanitizer; standalone `dist/zeckout-element.js`; 0 external CDN |

### Mainnet Scaling, 2025–2026 Literature Grounding & Field Comparison

Post-NU7 Zcash (ZIP-218, 25 s blocks = `3,456 blocks/day`) makes linear Equihash header submission (`~626k gas/header` ≈ `2.16B gas/day`) ideal for zero-assumption verification, while Zcash's native **ZIP-221 Heartwood MMR** (`hashChainHistoryRoot` inside `hashBlockCommitments`) enables **>95% mainnet gas compression** with zero changes to `ZeckoutOrders.sol` or `ZeckoutPayable.sol` (full derivation in [`docs/FLYCLIENT-AND-COMPARISON.md`](docs/FLYCLIENT-AND-COMPARISON.md)):

- **FlyClient on Zcash ZIP-221 MMR ([arXiv:2604.26736](https://arxiv.org/abs/2604.26736), Perazzo & Capecchi, Apr 2026):** First production FlyClient prover on Zcash Mainnet's ZIP-221 MMR; proves consensus-enforced MMR roots resist chain-sewing and tightens sample counts under a concrete economic adversary model.
- **Non-Interactive Shielded Inclusion vs. Transparent HTLCs ([arXiv:2508.04641](https://arxiv.org/abs/2508.04641), Singh, Ribeiro & Mandal, ACM AFT 2025 — *4-Swap*):** Shows why shared-preimage HTLC swaps leak cross-chain links and require multi-round interactivity or heavy collateral to deter griefing — avoided by Zeckout's one-way shielded payment + on-chain ZK proof.
- **zkVM Agility for Post-Quantum Pools ([ePrint 2026/2596](https://eprint.iacr.org/2026/2596), Ray — *ANNULAR*):** Because Zeckout verifies notes inside a RISC Zero zkVM guest rather than hard-coded Solidity curve circuits, migrating to future post-quantum Zcash pools swaps only the guest `imageId` without rewriting `ZeckoutOrders.sol` or `ZeckoutPayable.sol`.
- **zkVM Soundness Defense-in-Depth ([ePrint 2026/3184](https://eprint.iacr.org/2026/3184), Li et al. — *LACUNA*):** Motivates pairing native Rust `seam verify-witness` cross-checking with an immutable, ownerless `RiscZeroGroth16Verifier 3.1.0` and an explicit `redeploy-on-bug` policy.

| Mainnet Relay Strategy | On-Chain Complexity | Daily BSC Gas (3,456 blocks/day) | Daily Cost @ 0.1 gwei | Reduction vs. Linear |
|---|---|---|---|---|
| **Linear `ZcashHeaderRelay`** (live Chain 56 & Chain 97) | $O(N)$ Equihash headers | `~2.163B gas` | `~0.216 BNB` | Baseline |
| **Native Solidity FlyClient (ZIP-221 / `arXiv:2604.26736`)** | $O(\log N)$ difficulty-weighted samples | `~75.0M gas` (~120 checks/day) | `~0.0075 BNB` | **96.5% cheaper** |
| **ZK-Folded Checkpoint Relay (RISC Zero 3.1.0 + ZIP-221)** | $O(1)$ Groth16 per 30-min checkpoint | `~14.9M gas` (48 × 310k gas) | `~0.0015 BNB` | **99.3% cheaper** |

#### Full Field Cryptographic Comparison (ZEC × BNB Chain Track, Updated 2026-12-26)

| Property | **Zeckout (Ours)** | **Zelay** (`zelay-bnb`) | **Tearoff** (`2026-12-25`) | **Underpass / Payhatch** | **NoirRail** |
|---|---|---|---|---|---|
| **Zcash Equihash (200,9) PoW Verified on BSC?** | **Yes — full ZIP-218 chain live on BSC Mainnet (56) & Testnet (97)**: `ZcashHeaderRelay` + `0x09` BLAKE2b (4 real Zcash Mainnet NU8 headers `#3,715,018..#3,715,021` on Chain 56 + 18 NU8 headers on Chain 97; >95% ZIP-221 FlyClient path) | **Yes — full chain**: `ZcashHeaderChain` (413k gas/header batched locally) | **Partial (single block, undeployed)**: 2026-12-25 added `ShieldedPaymentVerifier.sol` verifying one block without cumulative PoW / ZIP-218 difficulty chain; main path uses treasurer + BAS | **No** (0 custom Zcash verification contracts on BSC; NEAR Intents 1Click API) | **No** (secp256k1 message auth only) |
| **Zero Transparent Zcash Address & On-Chain Privacy?** | **Yes** — 100% NU8 Ironwood Orchard-only UA + 60/60 ZIP-316 stripper + per-order UIVK; zero Zcash txid/OCK in BSC calldata | **No** — settles into transparent `t2…` P2SH with public amounts & custom CLI collect | **Normal path: Yes** (Orchard OCK receipt; account viewing key export). **Backstop:** passes OCK in public BSC calldata (exposes amount, recipient, memo & txid) | **Partial** — shielded NoirWallet send routed via 1Click solver (Payhatch deposits into transparent `t1…`; Underpass routes via NEAR private shard + 1Click) | **Partial** — shielded ZEC via 1Click quotes |
| **Shielded ZEC Proven on BSC & Gas Cost** | **Yes — ZK (`349,890 gas`)**: ownerless RISC Zero 3.1.0 Groth16 (`0xe71e6620`, live Order #1 & #2) + masked amount `M` | **No** — transparent P2SH txid Merkle inclusion only (no shielded note proof) | **Backstop (`~2.4M gas`, `6.86×` higher)**: Solidity ChaCha20 + Pallas + Sinsemilla via public OCK; `v6` only (no NU8 `v7`); main path uses treasurer | **No** (1Click solver settlement on BSC Mainnet) | **No** (1Click / relayer) |
| **Bridge / Custodian / Trusted Treasurer?** | **None** — immutable ownerless contracts | None on relay/market (seller uses custom `collect.ts`) | Main path: trusted treasurer authorizes BSC release; backstop undeployed | NEAR Intents 1Click solver & backend API | 1Click solver / relayer |
| **0-BNB Gas Funding, Merchant Hook & Live Audit** | **All included** (`NativeBNB` 0-BNB preset, `ZeckoutPayable.sol`, `/judges` 1-click Run All + 15s replay, `verify.html` UIVK JSON/Formula-Safe CSV export, `/llms.txt`, `npm run verify:live`) | Custom P2SH swap market | Reimbursement pool + BAS + browser `ethereumjs` sandbox + CSV batch | Mainnet 1Click payouts + `/replay` & `/find` | Atomic BEP-20 + 0-BNB gas funding via 1Click |

*Factual engineering summary: `Zelay` verifies Equihash (200,9) headers on-chain for transparent P2SH swaps; `Tearoff` added a single-block Solidity `ShieldedPaymentVerifier.sol` on 2026-12-25 (`~2.4M gas`, public OCK calldata, `v6` only, undeployed); `Underpass` and `Payhatch` execute BSC Mainnet transfers through NEAR Intents 1Click. Zeckout combines a full ZIP-218 Equihash PoW light client with **100% shielded NU8 (`v7` + `v6`) Ironwood payments, ownerless RISC Zero 3.1.0 Groth16 proofs (`349.8k gas`, zero OCK calldata), masked amounts `M`, and Zero-Indexer v0.2.0 dual-source consensus**.*

---

## 5. Known Limitations, Trust Assumptions & Honest Operational Requirements

- **Prover Hardware Requirement & v3 Speedup (No Browser-Side zkVM Claim):** Generating a RISC Zero 3.1.0 Groth16 proof for emergency force-settlement (`prove()`) requires an NVIDIA GPU (CUDA) or delegated prover. On our live Chain-97 v2 contracts, Order #1 ran `69,468,160` padded `po2=18` prover cycles (`265` segments, `3,111.6 s` / `51.9 min` STARK + `467.8 s` Docker Groth16 wrap on RTX 3060 Ti). In v3, rebasing `risc0-bigint2` (`1.4.14` in bench lock) onto `pasta_curves 0.6.4` (`prover/pasta-curves-0.6.4-zkvm/`) reduced the exact same Order #1 NU8 witness to **`21,495,808` padded `po2=18` prover cycles (`82` segments = `3.23×` fewer prover cycles; `16,341,422` user cycles) and `360.9 s` (`6.02 min`) on RTX 3060 Ti — an `8.62×` wall-clock speedup** with a byte-for-byte identical ABI journal (`docs/ZKVM-ACCELERATION.md`). Live v2 Chain-97 `imageId`s remain untouched so existing on-chain proofs stay 100% intact; v3 `imageId`s (`0xf133ed87…0796` masked / `0xfadfa5d5…6374` plain) target the next immutable verifier deployment. Normal merchant-online checkouts require **zero GPU** (`48,954 avg gas` EIP-712 release).
- **Ownerless Verifier Policy:** `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`) is deployed directly without an upgradeable admin router, preserving Zeckout's `no owner, no pause, no upgrade` guarantee. If a future RISC Zero vulnerability is disclosed, new orders migrate to a freshly deployed verifier contract (redeploy-on-bug policy).
- **Testnet Security & Relay Feeding:** Testnet proof of work provides no economic security; contracts have not yet undergone a paid external audit. Proven Zcash anchors remain permanently readable on `ZcashHeaderRelay.bestChain` even when the testnet header feeder is idle.
- **Third-Party Dependencies & Licenses:**
  - Seam (MIT, upgraded in-house to Zcash NU8 `0x42E13092` / `zcash_primitives 0.32.1` / `orchard 0.17.0` / `TxVersion::V7` + `PoolType::PqTransparent` fix — upstream PR branch prepared)
  - RISC Zero Ethereum Contracts `v3.1.0` (`Apache-2.0`, unmodified vendored source in `contracts/src/risc0/`)
  - OpenZeppelin Contracts `5.7.0` (`MIT`)
  - `@rhea-finance/zcash-wallet-adapter@0.2.14` (`NoirZcashWalletAdapter`, integrated with `window.noirwallet.zcash` + `noirwallet#initialized` auto-discovery; verified end-to-end live with official SHA-256-verified **NoirWallet `v2.3.1`** Chrome extension on `https://zeckout.sidecoo.com/` — `Extension v2.3.1 detected` → Testnet Mode `Connect` → `zcash_sendTransaction` with `fundingSource: "shielded"` and `seam1:5cf7b985…` memo → real Zcash NU8 Testnet txid `8514cf4c…724` confirmed at `#4,785,097` (`v6` Overwintered, `9,166 B`, `0x42E13092`), natively accepted by `seam verify-witness` (`ok: true`, anchor `#4,785,098`) → Chain-97 Order #4 settled `ReceiverReleased` via `0x04f2282d…e31a`; note that NoirWallet only injects on `https://` and `http://localhost`, not `127.0.0.1`; upstream npm package currently declares no explicit `license` field)
  - `viem`, `@noble/hashes`, `qrcode`, `react`, `vite`, `vitest`, `Foundry` (MIT / Apache-2.0)
- **Voluntary Demo Disclosure (SPEC G16):** The Zcash testnet demo payment records in [`evidence.json`](evidence.json) belong to a disposable demo wallet disclosed voluntarily so judges can audit the end-to-end flow; real Zeckout orders never reveal Zcash txids on BSC.

---

## 6. Drop-In Merchant Integration (Web Component & `ZeckoutPayable.sol`)

### A. 8-Line Web Component (`<zeckout-checkout>`)

Build the standalone Web Component bundle with `cd apps/web && npm run build` (outputs `dist/index.html`, `dist/verify.html`, and `dist/zeckout-element.js`), pre-wired to live Chain-97 `ZeckoutOrders` (`0x3b25cDec0D652923921B34a9D5Cc261955f2B56b`):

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

### B. Solidity Merchant Hook (`contracts/src/ZeckoutPayable.sol`)

Any BSC smart contract can accept trustless shielded ZEC (backed by live Equihash + Groth16, zero transparent ZEC addresses) by inheriting [`ZeckoutPayable.sol`](contracts/src/ZeckoutPayable.sol) — strictly enforces `ord.opener == address(this)` (preventing third-party `notify` spoofing), receives the full canonical `IZeckoutOrders.Order` struct, supports lightweight automatic push inside `ZeckoutOrders.NOTIFY_GAS_STIPEND` (`100,000 gas`), and provides a permissionless `claimZeckoutSettlement(orderId)` pull fallback for heavier merchant hooks:

```solidity
import {ZeckoutPayable} from "./ZeckoutPayable.sol";
import {IZeckoutOrders} from "./IZeckoutOrders.sol";

contract MyMerchantStore is ZeckoutPayable {
    constructor(IZeckoutOrders zeckout_) ZeckoutPayable(zeckout_) {}

    function _onZeckoutSettled(bytes32 orderId, IZeckoutOrders.Order memory ord) internal override {
        // Guaranteed: ord.opener == address(this) && ord.status == Status.Settled
        // Triggered once per merchant-opened shielded ZEC order (push or pull fallback)
    }
}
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
# 0. One-line zero-wallet live Chain-97 + Zero-Indexer v0.2.0 public audit (21/21 checks)
npm install
npm run build
npm run verify:live

# 1. Smart contracts (31/31 local incl. ZeckoutPayable + 5/5 mutation kill rate + 5/5 live Chain-97 fork tests)
cd contracts
forge test --no-match-path "test/*Fork*.t.sol" -vv
python scripts/run-mutations.py
forge test --match-contract BscTestnetForkTest --fork-url https://bsc-testnet-rpc.publicnode.com -vv

# 2. TypeScript SDK (29/29 incl. 60/60 ZIP-316 vectors, Zero-Indexer, orchard 0.17 WASM, adapter 0.2.14) & Watcher (13/13)
cd ..
npm run typecheck
npm test

# 3. Web storefront, /judges desk, /llms.txt, independent verify.html & <zeckout-checkout> (15/15)
cd apps/web
npm install
npm run typecheck
npm test
npm run build
npm run preview
```

---

## 8. Repository Map

- [`contracts/`](contracts/) — `ZeckoutOrders.sol`, `ZeckoutPayable.sol` (inheritable merchant abstraction), `ZcashFinalityGate.sol`, `ZcashPaymentVerifier.sol`, `ZcashMaskedPaymentVerifier.sol`, `relay/ZcashHeaderRelay.sol` + `ZcashEquihash.sol` + `ZcashPow.sol`, unmodified `risc0/` v3.1.0 Groth16 verifier (`0xe71e6620`), deploy scripts, NU8 checkpoint config (`config/testnet-checkpoint-nu8-v2.json`), broadcast logs (`broadcast/*/97/`), Foundry unit/invariant/fork tests, and mutation harness.
- [`scripts/verify-live.mjs`](scripts/verify-live.mjs) — Zero-wallet `npm run verify:live` public audit verifying 6/6 Sourcify contracts, 18 NU8 Equihash headers, live Order #1/#2/#3 cryptographic state & revert selectors, and Zero-Indexer v0.2.0 dual-source consensus.
- [`prover/uivk-wasm/`](prover/uivk-wasm/) & [`prover/pasta-curves-0.6.4-zkvm/`](prover/pasta-curves-0.6.4-zkvm/) — Pure Rust `orchard 0.17` `wasm32-unknown-unknown` UIVK crate (70 KB) + rebased `pasta_curves 0.6.4` `risc0-bigint2 1.4` zkVM accelerator patch (`8.62×` RTX 3060 Ti GPU speedup).
- [`packages/sdk/`](packages/sdk/) — `@zeckout/sdk`: embedded `orchard 0.17` WASM UIVK deriver, strict ZIP 316 Bech32m + F4Jumble parser + `stripTransparentReceivers()` (**60/60 official Zcash ZIP-316 vectors**), Shielded Labs Zero-Indexer v0.2.0 gRPC-Web dual-source client (`zeroIndexer.ts`), `@rhea-finance/zcash-wallet-adapter@0.2.14` (`window.noirwallet.zcash` auto-discovery), 64-bit amount masking, fail-closed A3 verifier, and hardened ZIP 321 fallback.
- [`services/watcher/`](services/watcher/) — `@zeckout/watcher`: switchable `lightwalletd` / `zero-indexer-dual` (`ZeroIndexerCrossCheckedScanner`), native Rust `seam verify-witness` CLI delegation, relay-header finality + Merkle + ZIP 244/248 `blockCommitments`, atomic JSON store, at-most-once EIP-712 signer, deduplicating keeper, and allowlist redaction.
- [`apps/web/`](apps/web/) — Static Vite + React + TypeScript storefront (incl. 0-BNB New Wallet Gas Funding preset), dedicated [`judges.html`](apps/web/judges.html) (`/judges` 30-second verification desk + interactive "Try to Trace Order #1" check), plain-text [`public/llms.txt`](apps/web/public/llms.txt), top-level independent [`verify.html`](apps/web/verify.html), Live 5-Layer Chain-97 `eth_call` Attack Lab + Zero-Indexer v0.2.0 cross-check panel, standalone `<zeckout-checkout>` Shadow DOM element (`dist/zeckout-element.js`), Privacy Inspector, and Verification Ledger.
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — GitHub Actions CI covering Foundry (`31` local + `5/5` mutations + `5` Chain-97 fork = `36/36`), TypeScript SDK & Watcher, and Web build + static asset checks.
- [`docs/SPEC.md`](docs/SPEC.md) · [`docs/ZKVM-ACCELERATION.md`](docs/ZKVM-ACCELERATION.md) · [`docs/FLYCLIENT-AND-COMPARISON.md`](docs/FLYCLIENT-AND-COMPARISON.md) · [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json) · [`evidence.json`](evidence.json) · [`docs/verify/CORE-SDK-VERIFY.md`](docs/verify/CORE-SDK-VERIFY.md) · [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) · [`LICENSE`](LICENSE)
