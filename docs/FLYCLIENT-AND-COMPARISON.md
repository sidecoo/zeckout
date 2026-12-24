# FlyClient (IEEE S&P 2020 / Zcash ZIP-221 MMR) Mainnet Relay Analysis & Full Field Architecture Comparison

This document details two architectural pillars of Zeckout v3:
1. **Mainnet Relay Cost Compression via FlyClient / Zcash ZIP-221 MMR** — why Zeckout's live Chain-97 deployment verifies every consecutive Equihash (200,9) header linearly today, and how Zcash's native ZIP-221 Heartwood Merkle Mountain Range (MMR) compresses mainnet relay gas by **>95%** while preserving zero-trust PoW verification.
2. **Full Field Technical Comparison** — an objective, verifiable cryptographic comparison of Zeckout against peer ZEC × BNB Chain architectures (`Zelay`, `Tearoff`, `Underpass`, `Payhatch`, `NoirRail`, `ZecPledge`, and `ZeroLine`).

---

## 1. Mainnet Relay Economics: Linear Equihash vs. FlyClient (IEEE S&P 2020 / ZIP-221 MMR)

### Baseline: Live Linear `ZcashHeaderRelay` (Measured on BSC Testnet Chain 97)
Post-NU7 Zcash (ZIP 218, active on both NU8 Mainnet and NU8 Testnet) targets a **25-second** block spacing (`POST_NU7_POW_TARGET_SPACING = 25 s`), producing:

- **3,456 blocks/day** (`86,400 / 25`) · **103,680 blocks/month** (`30 days`)
- Measured on-chain Equihash (200,9) + BLAKE2b F (`0x09`) + ZIP 218 difficulty adjustment cost per header: **~626,000–658,920 gas** (live Chain-97 measurement: `658,920 gas` single header; ~`626,000 gas/header` in batches).
- **Daily linear relay gas on BSC:** `3,456 × 626,000 ≈ 2.163 × 10^9 gas/day` (`~2.16B gas/day`).
  - At BSC `0.1 gwei` (`10^-10 BNB/gas`): **~0.216 BNB/day** (~`6.49 BNB/month`).
  - At BSC `1.0 gwei` (congestion): **~2.16 BNB/day** (~`64.9 BNB/month`).
  - Complexity scales strictly linearly: **$O(N)$** Equihash verifications on BSC for $N$ Zcash blocks, regardless of whether 1 payment or 10,000 payments settle in that period.

Zeckout intentionally deploys linear Equihash verification (`ZcashHeaderRelay.sol`) on BSC Testnet today because it requires **zero additional cryptographic assumptions** beyond SHA-256d, BLAKE2b-256 (`0x09`), and Zebra's exact ZIP 218 difficulty rules — proven live across **18 consecutive real NU8 headers** (`#4,762,290..#4,762,308`, `chainWork = 2,467,727`).

### Mainnet Scaling Path: FlyClient (Bünz et al., IEEE S&P 2020) + Zcash ZIP-221 MMR

Zcash is uniquely suited to super-light clients because **ZIP-221 (Heartwood, active since Mainnet block `#903,000` and retained through NU8)** already commits a canonical **Merkle Mountain Range (MMR)** root (`hashChainHistoryRoot`) inside every block header's `hashBlockCommitments` (`ZIP 244 / ZIP 248`)!

In **FlyClient: Super-Light Clients for Cryptocurrencies** (Benedikt Bünz, Lucianna Kiffer, Loi Luu, Mahdi Zamani, *IEEE Symposium on Security and Privacy 2020*, [IACR ePrint 2019/226](https://eprint.iacr.org/2019/226)):
- Instead of submitting all $N$ headers linearly ($O(N)$), a prover commits to the chain tip header $H_N$ (whose `hashBlockCommitments` already binds the ZIP-221 MMR root over every prior block in the epoch) and proves cumulative work by opening **$O(\log N)$ randomly sampled headers** (using Fiat-Shamir non-interactive sampling weighted by block difficulty, parameterised by adversarial hash-rate fraction $c$ and security parameter $\lambda = 128$ bits).
- Even more cleanly for Zeckout, we already run a **RISC Zero 3.1.0 Groth16 zkVM** on BSC (`~238k–350k gas` per verification). Two complementary ZIP-221 mainnet compression modes exist:

| Mainnet Relay Mode | On-Chain Complexity | Daily BSC Gas (3,456 ZEC blocks/day) | Daily Cost @ 0.1 gwei | Daily Cost @ 1.0 gwei | Gas Reduction vs. Linear | Trust / Cryptographic Assumption |
|---|---|---|---|---|---|---|
| **Linear `ZcashHeaderRelay`** (live on Chain 97 today) | $O(N)$ — every header verified on BSC | `~2,163,456,000 gas` (3,456 × 626k) | `~0.216 BNB` | `~2.163 BNB` | Baseline (`0%`) | Zcash PoW + BSC `0x09` BLAKE2b precompile only |
| **Native Solidity FlyClient (ZIP-221 MMR)** (`k ≈ 90–140` sampled Equihash checks per epoch update, e.g. 1 checkpoint/day) | $O(\log N)$ sampled headers + MMR inclusion | `~75,000,000 gas` (~120 × 626k, 1×/day) | `~0.0075 BNB` | `~0.075 BNB` | **96.5% reduction** | Zcash PoW + ZIP-221 MMR + Fiat-Shamir random oracle ($\lambda=128$, $c=0.5$) |
| **ZK-Folded Checkpoint Relay (RISC Zero 3.1.0 + ZIP-221 MMR)** (1 Groth16 batch proof every 60–360 blocks = 10–48 checkpoints/day) | $O(1)$ on-chain per checkpoint (`~310k gas`) | `~14,880,000 gas` (48 × 310k, every 30 min) or `~3,720,000 gas` (12 × 310k, every 2h) | `~0.0015 BNB` (30m) / `~0.00037 BNB` (2h) | `~0.015 BNB` (30m) / `~0.0037 BNB` (2h) | **99.3% – 99.8% reduction** | Same RISC Zero 3.1.0 Groth16 verifier already pinned on BSC + Zcash PoW |

#### Key Quantitative Takeaways
1. **ZIP-221 requires zero Zcash protocol changes:** Every Zcash NU8 block header already embeds `hashBlockCommitments = BLAKE2b-256("ZcashBlockCommit", hashChainHistoryRoot || hashAuthDataRoot || terminator)`. Zeckout's watcher (`services/watcher/src/inclusion.ts`) and Seam guest already parse and verify `blockCommitments`.
2. **>95% Mainnet Cost Compression:** Upgrading from linear `submitHeaders` to either native ZIP-221 FlyClient sampling (**96.5% gas reduction**) or ZK-folded 30-minute RISC Zero checkpoints (**99.3% gas reduction**) brings BSC mainnet relay operating cost down to **~$0.0015–$0.0075 BNB/day at 0.1 gwei** while keeping `ZeckoutOrders.sol` and `ZeckoutPayable.sol` completely unchanged (only the `IZcashHeaderRelayReader` backend swaps!).
3. **Finality latency preserved:** In the ZK-folded checkpoint design, a 30-minute checkpoint cadence (72 ZEC blocks/checkpoint) still matches typical Zcash exchange confirmation depth while cutting daily BSC gas from `2.16B` to `14.9M` (`145×` cheaper).

---

## 2. Full Field Technical Comparison (ZEC × BNB Chain Track)

All entries below reflect verifiable on-chain and source-code properties observed across the BNB Chain Privacy Hackathon ZEC × NoirWallet track (December 2026):

| Dimension | **Zeckout (Ours)** | **Zelay** (`zelay-bnb`) | **Tearoff** | **Underpass / Payhatch** | **NoirRail** | **ZecPledge / ZeroLine** |
|---|---|---|---|---|---|---|
| **Zcash PoW / Equihash Verified on BSC?** | **Yes** — `ZcashHeaderRelay` + `ZcashEquihash` via BSC `0x09` BLAKE2b (18 real NU8 blocks live; ~626k gas/header linear, >95% ZIP-221 FlyClient path) | **Yes** — `ZcashHeaderChain` (413k gas/header batched on local chain) | **No** (off-chain browser/treasurer verification + BAS attestation) | **No** (0 custom BSC Zcash verification contracts) | **No** (secp256k1 message auth only) | **No** (P2SH hashlock / preimage) |
| **Zero Transparent Zcash Address?** | **Yes** — 100% NU8 Ironwood Orchard-only UA + 60/60 ZIP-316 transparent stripper + per-order UIVK | **No** — settles into transparent `t2…` P2SH with public amounts & timing | **Yes** — Orchard OCK single-output receipt (requires account viewing key export) | Partial (shielded NoirWallet send; 1Click solver & public status endpoints see routing/destination) | Partial (1Click quote flow) | **No** — transparent `t2`/`t3` P2SH |
| **Shielded ZEC Payment Proven by ZK on BSC?** | **Yes** — ownerless RISC Zero 3.1.0 Groth16 (`0xe71e6620`, `349.8k gas`, live Order #1 & #2) + masked amount `M` | **No** — transparent P2SH txid Merkle inclusion only (public amounts) | **No** — off-chain OCK verified by trusted treasurer | **No** (1Click solver settlement) | **No** (1Click / relayer) | **No** (P2SH preimage / BSC-side only) |
| **Custodian / Bridge / Trusted Treasurer?** | **None** — immutable ownerless contracts, zero admin/pause keys | None on relay/market (seller spends via custom `collect.ts`) | Trusted treasurer controls BSC payout | Relies on 1Click solver & backend API | 1Click solver / relayer | Lender bond / maker trust |
| **Zero-Indexer v0.2.0 Dual-Source Cross-Check** | **Yes** — `zero.zec.rocks` (Zebra) + `shield.fastz.cash` (Zakura) gRPC-Web fail-closed consensus | No | Browser dual-source (lightwalletd + Tatum) | No | No | No |
| **0-BNB Gas Funding, Merchant Hook & Live Audit** | **Yes** — `NativeBNB` 0-BNB preset, `ZeckoutPayable.sol`, `/judges`, `/llms.txt`, `npm run verify:live` (21/21) | Custom P2SH swap market | Reimbursement pool + BAS + CSV | Mainnet 1Click links + `/replay` & `/find` | Atomic BEP-20 + 0-BNB gas funding via 1Click | Custom loan/vault only |

---

## References
- B. Bünz, L. Kiffer, L. Luu, M. Zamani, *"FlyClient: Super-Light Clients for Cryptocurrencies,"* IEEE S&P 2020 ([ePrint 2019/226](https://eprint.iacr.org/2019/226)).
- Zcash Improvement Proposals: **ZIP-218** (25s Post-NU7 Target Spacing), **ZIP-221** (FlyClient Consensus-Layer MMR History Tree), **ZIP-244 / ZIP-248** (v5/v6/v7 Transaction Digest & Block Commitments), **ZIP-316** (Unified Addresses & Viewing Keys), **ZIP-321** (Payment Request URIs).
- S. Bowe, J. Grigg, D. Hopwood, *"Halo: Recursive Proof Composition without a Trusted Setup,"* [ePrint 2019/1021](https://eprint.iacr.org/2019/1021).
