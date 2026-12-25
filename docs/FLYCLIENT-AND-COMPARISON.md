# FlyClient (IEEE S&P 2020 / Zcash ZIP-221 MMR) Mainnet Relay Analysis & Full Field Architecture Comparison

This document details two architectural pillars of Zeckout v5:
1. **Mainnet Relay Cost Compression via FlyClient / Zcash ZIP-221 MMR** — why Zeckout's live relay verifies every consecutive Equihash (200,9) header linearly today, and how Zcash's native ZIP-221 Heartwood Merkle Mountain Range (MMR) compresses mainnet relay gas by **>95%** while preserving zero-trust PoW verification.
2. **Full Field Technical Comparison** — an objective, source-verified cryptographic comparison of Zeckout against peer ZEC × BNB Chain architectures (`Zelay`, `Tearoff`, `Underpass`, `Payhatch`, `NoirRail`, `ZecPledge`, and `ZeroLine`).

---

## 1. Mainnet Relay Economics: Linear Equihash vs. FlyClient (IEEE S&P 2020 / ZIP-221 MMR)

### Baseline: Live Linear `ZcashHeaderRelay` (Measured on BSC Chain 97 & Mainnet Fork)
Post-NU7 Zcash (ZIP 218, active on both NU8 Mainnet and NU8 Testnet) targets a **25-second** block spacing (`POST_NU7_POW_TARGET_SPACING = 25 s`), producing:

- **3,456 blocks/day** (`86,400 / 25`) · **103,680 blocks/month** (`30 days`)
- Measured on-chain Equihash (200,9) + BLAKE2b F (`0x09`) + ZIP 218 difficulty adjustment cost per header: **~626,000–658,920 gas** (live Chain-97 measurement: `658,920 gas` single header; ~`626,000 gas/header` in batches).
- **Daily linear relay gas on BSC:** `3,456 × 626,000 ≈ 2.163 × 10^9 gas/day` (`~2.16B gas/day`).
  - At BSC `0.05 gwei` (`5 × 10^-11 BNB/gas`): **~0.108 BNB/day** (~`3.24 BNB/month`).
  - At BSC `0.1 gwei` (`10^-10 BNB/gas`): **~0.216 BNB/day** (~`6.49 BNB/month`).
  - At BSC `1.0 gwei` (congestion): **~2.16 BNB/day** (~`64.9 BNB/month`).
  - Complexity scales strictly linearly: **$O(N)$** Equihash verifications on BSC for $N$ Zcash blocks, regardless of whether 1 payment or 10,000 payments settle in that period.

Zeckout intentionally deploys linear Equihash verification (`ZcashHeaderRelay.sol`) today because it requires **zero additional cryptographic assumptions** beyond SHA-256d, BLAKE2b-256 (`0x09`), and Zebra's exact ZIP 218 difficulty rules — proven live across **18 consecutive real NU8 headers** on Chain 97 (`#4,762,290..#4,762,308`, `chainWork = 2,467,727`) and dry-run verified on a BSC Mainnet (Chain 56) fork with consecutive real Zcash Mainnet NU8 headers.

### Mainnet Scaling Path: FlyClient (Bünz et al., IEEE S&P 2020; Perazzo & Capecchi, Apr 2026) + Zcash ZIP-221 MMR

Zcash is uniquely suited to super-light clients because **ZIP-221 (Heartwood, active since Mainnet block `#903,000` and retained through NU8)** already commits a canonical **Merkle Mountain Range (MMR)** root (`hashChainHistoryRoot`) inside every block header's `hashBlockCommitments` (`ZIP 244 / ZIP 248`).

- In **FlyClient: Super-Light Clients for Cryptocurrencies** (Bünz, Kiffer, Luu, Zamani, *IEEE S&P 2020*, [ePrint 2019/226](https://eprint.iacr.org/2019/226)), a prover commits to tip header $H_N$ and opens **$O(\log N)$ difficulty-weighted sampled headers** via Fiat-Shamir ($\lambda = 128$, adversarial hash-rate fraction $c$).
- In **Catching the Fly: Practical Challenges in Making Blockchain FlyClient Real** (Perazzo & Capecchi, Apr 2026, [arXiv:2604.26736](https://arxiv.org/abs/2604.26736)), the authors implement the **first production FlyClient prover directly on Zcash Mainnet's ZIP-221 MMR**, introduce a concrete economic adversary model that tightens sample counts, prove that consensus-enforced MMR roots eliminate chain-sewing attacks, and show consensus-compatible proof compression techniques.
- Even more cleanly for Zeckout, we already verify **RISC Zero 3.1.0 Groth16** proofs on BSC (`~238k–350k gas`). Two complementary ZIP-221 mainnet compression modes exist:

| Mainnet Relay Mode | On-Chain Complexity | Daily BSC Gas (3,456 ZEC blocks/day) | Daily Cost @ 0.1 gwei | Daily Cost @ 1.0 gwei | Gas Reduction vs. Linear | Trust / Cryptographic Assumption |
|---|---|---|---|---|---|---|
| **Linear `ZcashHeaderRelay`** (live today) | $O(N)$ — every header verified on BSC | `~2,163,456,000 gas` (3,456 × 626k) | `~0.216 BNB` | `~2.163 BNB` | Baseline (`0%`) | Zcash PoW + BSC `0x09` BLAKE2b precompile only |
| **Native Solidity FlyClient (ZIP-221 MMR / `arXiv:2604.26736`)** (`k ≈ 90–140` sampled Equihash checks per epoch update) | $O(\log N)$ sampled headers + MMR inclusion | `~75,000,000 gas` (~120 × 626k, 1×/day) | `~0.0075 BNB` | `~0.075 BNB` | **96.5% reduction** | Zcash PoW + ZIP-221 MMR + Fiat-Shamir random oracle ($\lambda=128$, $c=0.5$) |
| **ZK-Folded Checkpoint Relay (RISC Zero 3.1.0 + ZIP-221 MMR)** (1 Groth16 batch proof every 30–120 min) | $O(1)$ on-chain per checkpoint (`~310k gas`) | `~14,880,000 gas` (48 × 310k, every 30 min) or `~3,720,000 gas` (12 × 310k, every 2h) | `~0.0015 BNB` (30m) / `~0.00037 BNB` (2h) | `~0.015 BNB` (30m) / `~0.0037 BNB` (2h) | **99.3% – 99.8% reduction** | Same RISC Zero 3.1.0 Groth16 verifier already pinned on BSC + Zcash PoW |

#### Key Quantitative Takeaways
1. **ZIP-221 requires zero Zcash protocol changes:** Every Zcash NU8 block header already embeds `hashBlockCommitments = BLAKE2b-256("ZcashBlockCommit", hashChainHistoryRoot || hashAuthDataRoot || terminator)`. Zeckout's watcher (`services/watcher/src/inclusion.ts`) and Seam guest already parse and verify `blockCommitments`.
2. **>95% Mainnet Cost Compression:** Upgrading from linear `submitHeaders` to either native ZIP-221 FlyClient sampling (**96.5% gas reduction**) or ZK-folded 30-minute RISC Zero checkpoints (**99.3% gas reduction**) brings BSC mainnet relay operating cost down to **~$0.0015–$0.0075 BNB/day at 0.1 gwei** while keeping `ZeckoutOrders.sol` and `ZeckoutPayable.sol` completely unchanged (only the `IZcashHeaderRelayReader` backend swaps).
3. **Why Non-Interactive Shielded Inclusion Beats Transparent HTLCs (`arXiv:2508.04641`):** As analyzed in *4-Swap* (Singh, Ribeiro & Mandal, ACM AFT 2025, [arXiv:2508.04641](https://arxiv.org/abs/2508.04641)), hash-locked cross-chain swaps reuse a common preimage hash $H(s)$ across both chains (creating deterministic cross-chain linkage) and require multi-round interactivity or heavy bilateral collateral to deter griefing and bribery. Zeckout's one-way shielded payment + on-chain ZK inclusion proof avoids transparent HTLC scripts, cross-chain preimage linkage, and 250% lender-bond lockups.

---

## 2. Full Field Technical Comparison (ZEC × BNB Chain Track, Updated 2026-12-26)

All entries below reflect source-verified on-chain and repository properties observed across the BNB Chain Privacy Hackathon ZEC × NoirWallet track (as of December 25–26, 2026):

| Dimension | **Zeckout (Ours)** | **Zelay** (`zelay-bnb`) | **Tearoff** (`tearoff`, updated 2026-12-25) | **Underpass / Payhatch** | **NoirRail** | **ZecPledge / ZeroLine** |
|---|---|---|---|---|---|---|
| **Zcash PoW / Equihash Verified on BSC?** | **Yes — full ZIP-218 chain**: `ZcashHeaderRelay` + `0x09` BLAKE2b (18 real NU8 blocks live on Chain 97; zero-custody Chain-56 script dry-run verified; >95% ZIP-221 FlyClient path) | **Yes — full chain**: `ZcashHeaderChain` (413k gas/header batched on local chain; Chain 97 live) | **Partial (single block, undeployed)**: 2026-12-25 added `ShieldedPaymentVerifier.sol` checking a single block's Equihash without cumulative PoW / ZIP-218 difficulty chain; not yet deployed to public BSC | **No** (0 custom BSC Zcash verification contracts; uses NEAR Intents 1Click API) | **No** (secp256k1 message auth + 1Click quotes) | **No** (P2SH `hash160` / `OP_SHA256` hashlock; no Zcash PoW verification) |
| **Zero Transparent Zcash Address?** | **Yes** — 100% NU8 Ironwood Orchard-only UA + 60/60 ZIP-316 stripper + per-order ZIP-32 UIVK | **No** — settles into transparent `t2…` P2SH with public amounts & timing | **Normal path: Yes** (Orchard OCK receipt; exports account viewing key). **On-chain backstop:** exposes OCK, amount, recipient, memo & txid in public BSC calldata | **Partial** — shielded send from NoirWallet, routed via 1Click solver (Payhatch deposits to transparent `t1…`; Underpass routes via NEAR private shard + 1Click) | **Partial** (1Click quote flow) | **No** — transparent `t2` / `t3` P2SH addresses |
| **Shielded ZEC Proven on BSC & Gas Cost** | **Yes — ZK (`349,890 gas`)**: ownerless RISC Zero 3.1.0 Groth16 (`0xe71e6620`, live Order #1 & #2) + masked amount `M`, zero Zcash txid/OCK on BSC | **No** — transparent P2SH txid Merkle inclusion only (public amounts) | **Backstop contract (`~2.4M gas`, `6.86×` higher)**: Solidity ChaCha20 + Pallas + Sinsemilla via public OCK calldata; `v6` tx only (no NU8 `v7`); main path relies on treasurer + BAS | **No** (1Click solver settlement on BSC Mainnet) | **No** (1Click / relayer) | **No** (ZecPledge relies on manual lender `confirm()`; ZeroLine has 0 Zcash txs) |
| **NU8 (`TxVersion::V7`) Compatibility** | **Yes** — native NU8 `v7` + `v6` + `PoolType::PqTransparent` | **Yes** — `v5` / `v6` / `v7` transparent P2SH | **v6 only** on `ShieldedPaymentVerifier.sol` (does not parse NU8 `v7`) | Delegated to NoirWallet + 1Click | Delegated to NoirWallet + 1Click | Transparent P2SH scripts |
| **Custodian / Bridge / Trusted Treasurer?** | **None** — immutable ownerless contracts, zero admin/pause keys | None on relay/market (seller spends via custom `collect.ts`) | Main path: trusted treasurer authorizes BSC payout; backstop undeployed | Relies on NEAR Intents 1Click solver & API | 1Click solver / relayer | ZecPledge: 250% lender bond; ZeroLine: `Ownable` + `aspOperator` |
| **Zero-Indexer v0.2.0 Dual-Source Cross-Check** | **Yes** — `zero.zec.rocks` (Zebra) + `shield.fastz.cash` (Zakura) gRPC-Web fail-closed consensus | No | Browser dual-source (lightwalletd + Tatum) | No | No | No |
| **UX, Audit & Merchant Tooling** | `ZeckoutPayable.sol`, `<zeckout-checkout>`, 0-BNB gas preset, `/judges` 1-click Run All + 15s replay, `verify.html` selective UIVK JSON/Formula-Safe CSV export, `/llms.txt`, `npm run verify:live` | Custom P2SH swap market | Reimbursement pool + BAS + browser `ethereumjs` sandbox + CSV batch | Mainnet 1Click payouts, `/replay` & `/find` | Atomic BEP-20 + 0-BNB gas via 1Click | Custom loan / vault apps |

---

## References
- B. Bünz, L. Kiffer, L. Luu, M. Zamani, *"FlyClient: Super-Light Clients for Cryptocurrencies,"* IEEE S&P 2020 ([ePrint 2019/226](https://eprint.iacr.org/2019/226)).
- P. Perazzo, D. Capecchi, *"Catching the Fly: Practical Challenges in Making Blockchain FlyClient Real,"* Apr 2026 ([arXiv:2604.26736](https://arxiv.org/abs/2604.26736)).
- K. Singh, V. J. Ribeiro, S. Mandal, *"4-Swap: Achieving Grief-Free and Bribery-Safe Atomic Swaps Using Four Transactions,"* ACM AFT 2025 ([arXiv:2508.04641](https://arxiv.org/abs/2508.04641)).
- D. Ray, *"ANNULAR: Post-Quantum Private Transactions from Isogenies with Recursive Batch Verification,"* 2026 ([ePrint 2026/2596](https://eprint.iacr.org/2026/2596)).
- Y. Li, L. Wang, K. Wang, Z. Guan, K. Wang, J. Gao, *"LACUNA: Constraint-Guided Fuzzing for zkVM Soundness Bugs,"* 2026 ([ePrint 2026/3184](https://eprint.iacr.org/2026/3184)).
- S. Bowe, J. Grigg, D. Hopwood, *"Halo: Recursive Proof Composition without a Trusted Setup,"* ([ePrint 2019/1021](https://eprint.iacr.org/2019/1021)).
- Zcash Improvement Proposals: **ZIP-218** (25s Post-NU7 Target Spacing), **ZIP-221** (FlyClient Consensus-Layer MMR History Tree), **ZIP-244 / ZIP-248** (v5/v6/v7 Transaction Digest & Block Commitments), **ZIP-316** (Unified Addresses & Viewing Keys), **ZIP-321** (Payment Request URIs).
