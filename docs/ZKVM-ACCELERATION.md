# Zeckout v3 — RISC Zero 3.1.0 zkVM Acceleration (`pasta_curves 0.6.4` + `risc0-bigint2`)

## Executive Summary

Rebasing Seam's RISC Zero `bigint2` field-arithmetic patch (`risc0-bigint2 1.4.14`) onto **`pasta_curves 0.6.4`** (required by `orchard 0.17.0` for Zcash NU8) cuts real RTX 3060 Ti CUDA proving time on live Chain-97 Order #1 (`0.003 TAZ`, NU8 block `#4,762,302`, masked `M = 12259966637501236319`) from **`3,111.6 s` (`51.9 min`)** down to **`360.9 s` (`6.02 min`)** — a measured **`8.62×` wall-clock GPU speedup (`-88.4%`)**, while emitting a **byte-for-byte identical ABI journal**.

- Patch file: [`prover/pasta-curves-0.6.4-zkvm/pasta_curves-0.6.4-risc0-bigint2.patch`](../prover/pasta-curves-0.6.4-zkvm/pasta_curves-0.6.4-risc0-bigint2.patch) (268 lines, dual `MIT OR Apache-2.0` license preserved).
- Host regression suite: **136/136 native `pasta_curves` unit tests PASS** (`cargo test --lib`).

---

## Measured v2 vs. v3 Benchmark (Same Witness, Same RTX 3060 Ti GPU)

| Metric | v2 Live on Chain 97 (`pasta_curves 0.6.4` unpatched) | v3 Accelerated (`pasta_curves 0.6.4` + `risc0-bigint2`, `1.4.14` in bench lock) | Improvement |
|---|---|---|---|
| **Order #1 (Masked NU8 `0.003 TAZ`) — Total Prover Cycles (`po2=18`, 8 GB GPU)** | `69,468,160` (`265` segments) | **`21,495,808`** (`82` segments; `16,341,422` raw user cycles / `1.2 s` execute) | **`3.23×` fewer prover cycles & segments** |
| **Order #1 — RTX 3060 Ti CUDA Succinct STARK Prove** | `3,111.6 s` (`51.9 min`) | **`360.9 s` (`6.02 min`)** (`223,610 B` verified receipt) | **`8.62×` faster (`-88.4%`)** |
| **Order #2 (Plain NU8 `0.002 TAZ`) — Cycles** | `69,074,944` padded `po2=18` | **`16,230,312` raw user cycles** (`17` `po2=20` segs, `1.7 s` execute) | Consistent `~3.2×` prover / `~4.2×` user cycle drop |
| **Compiled `ProgramBinary` (`R0BF`) ELF Size** | `1,643,244 B` | **`1,252,496 B`** | **`-23.8%` smaller** |
| **ABI Journal Parity vs. Native Rust & Live Chain 97** | Exact match | **Byte-for-byte identical** (`0x0000…42e13092…aa2426b36266c45f`) | `100%` parity |

---

## Image ID Stratification (Zero Breaking Changes to Live Chain-97 Contracts)

Because changing the guest ELF changes the RISC Zero `imageId`, Zeckout strictly stratifies v2 live verifiers and v3 accelerated verifiers so existing live Chain-97 evidence (`Order #1 Settled(PaymentProven)`, `Order #2 Pending`) remains **100% intact and auditable**:

| Guest / Build Tier | Pinned `imageId` | `R0BF` Binary SHA-256 | Chain-97 Deployment Status |
|---|---|---|---|
| **v2 Live `payment-test`** (plain NU8) | `0xf3ccc7f740d8c8b609b05414444e50092004fe29ba25296b85d8c19c90dd6c7d` | `5d875844bc81f43faa9c54714376a00a4f5204c4a73efb5e668125f0f90e0458` | **LIVE & ACTIVE** on `ZcashPaymentVerifier` (`0x3b40eD…b6A3`), Order #2 proven |
| **v2 Live `payment-masked-test`** (masked NU8) | `0x738bfeaebe350b2ab29d96fe0b3d7f2176b573f65bfd338bc3fe46f42a98de1e` | `ebea854e138e59c0b4a725d4a7452fe55adbacb29cb108567dde69d0b87f12db` | **LIVE & ACTIVE** on `ZcashMaskedPaymentVerifier` (`0x62c83E…3168`), Order #1 settled |
| **v3 Accelerated `payment-test-v3`** (plain NU8) | `0xfadfa5d52e33182904194e79f1bbcbd38c01b0ae610048c867e24190ef246374` | `efd16122eca8b227334bd708241eb5cfc8fa87b11b1cb305b0a1bcd26e3eac2f` | Ready for next immutable verifier deployment (same ownerless `RiscZeroGroth16Verifier 3.1.0` & `ZcashHeaderRelay`) |
| **v3 Accelerated `payment-masked-test-v3`** (masked NU8) | `0xf133ed870b84108e89149e68646e0fe65b3dd5f573ee159af00f13ba801f0796` | `06e30b1390e24e2ce02763a95604f72c4db223df8de6679683539a7965c41fdc` | Proven & verified on RTX 3060 Ti in `360.9 s`; ready for next immutable verifier deployment |

Note that `ZeckoutOrders.sol` is immutable by design (`no owner, no pause, no upgrade`). Deploying v3 verifiers simply deploys fresh `ZcashPaymentVerifier` / `ZcashMaskedPaymentVerifier` + `ZeckoutOrders` instances pointing to the **same** ownerless `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`) and `ZcashHeaderRelay` (`0xA3Adfe…EbE0`).

---

## Cryptographic Upgradeability & Soundness Defense (2026 Literature)

- **zkVM Agility for Post-Quantum Shielded Pools ([ePrint 2026/2596](https://eprint.iacr.org/2026/2596), *ANNULAR*):** Unlike protocols that hard-code Pallas/Sinsemilla or BN254 Poseidon circuits directly in Solidity, Zeckout isolates Zcash note verification inside a general-purpose RISC Zero zkVM guest. If Zcash introduces post-quantum note commitments (e.g., Shielded Labs' Project Epoch or isogeny/STARK designs such as *ANNULAR*), migrating requires swapping only the guest `imageId` in a fresh verifier — with zero changes to `ZeckoutOrders.sol` or merchant `ZeckoutPayable.sol` contracts.
- **Defense-in-Depth Against zkVM Soundness Bugs ([ePrint 2026/3184](https://eprint.iacr.org/2026/3184), *LACUNA*):** Constraint-guided fuzzing research (*LACUNA*) underscores why production systems should not rely solely on a single opaque proving stack or an admin-upgradeable verifier router. Zeckout pairs native Rust `seam verify-witness` cross-checking in the watcher with an **ownerless, non-upgradeable `RiscZeroGroth16Verifier 3.1.0`** and an explicit `redeploy-on-bug` migration policy.
