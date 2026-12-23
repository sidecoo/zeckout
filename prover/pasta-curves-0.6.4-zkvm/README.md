# `pasta_curves 0.6.4` RISC Zero `bigint2` zkVM Accelerator Patch (Zeckout v3)

## Why This Patch Exists

Upgrading Seam to Zcash **NU8 (`0x42E13092`)** requires `orchard 0.17.0`, which depends on `pasta_curves ^0.6.2` (`0.6.4`). Cargo therefore ignored Seam's older pre-NU8 vendored `pasta_curves 0.6.1` patch (`ZECURED PATCH`), causing all Pallas/Vesta `Fp` and `Fq` modular arithmetic inside the RISC Zero 3.1.0 zkVM to fall back to emulated 64-bit Montgomery math on 32-bit RISC-V (`69.47M` cycles / `265` `po2=18` segments / `51.9 min` on RTX 3060 Ti).

This directory contains the clean, auditable rebase of the RISC Zero `bigint2` field-arithmetic accelerator (`risc0-bigint2 1.4`) onto **`pasta_curves 0.6.4`** (retaining `pasta_curves`' dual `MIT OR Apache-2.0` license).

## What Changes

Only 3 files in `pasta_curves 0.6.4` are modified (`pasta_curves-0.6.4-risc0-bigint2.patch`, 268 lines):
1. **`Cargo.toml`**: Adds `[target.'cfg(target_os = "zkvm")'.dependencies.risc0-bigint2] version = "1.4"`.
2. **`src/fields/fp.rs`** & **`src/fields/fq.rs`**:
   - Extends `MODULUS_LIMBS_32`'s `cfg` gate to `any(feature = "bits", test, target_os = "zkvm")` (fixing a `0.6.4` upstream cfg narrowing that would otherwise fail when `bits` is disabled inside zkVM).
   - Routes `mul_runtime`, `square_runtime`, `sqr_n_mul_runtime`, `invert`, and `invert_vartime` through `risc0_bigint2::field::modmul_256` and `modinv_256` strictly under `#[cfg(target_os = "zkvm")]`.
   - Preserves canonical Montgomery invariants (`(aR)(bR) * R^-1 mod m = abR`, `(aR)^-1 * R^2 mod m = a^-1 R`), leaving host targets (`x86_64`, `aarch64`, `wasm32`) 100% unchanged (**136/136 native `pasta_curves` unit tests pass**).

## Compatibility Stratification (v2 Live On-Chain vs. v3 Accelerated)

> **CRITICAL:** Patching `pasta_curves` inside the RISC Zero guest changes the compiled guest ELF and therefore its pinned `imageId`. Zeckout **never** mutates or breaks live Chain-97 contracts:
>
> - **v2 Live Chain-97 Verifiers (Unchanged & Active):**
>   - `ZcashMaskedPaymentVerifier` (`0x62c83ED3b162774b414d56e30C81e8640FD93168`): pinned to v2 NU8 masked `imageId` `0x738bfeaebe350b2ab29d96fe0b3d7f2176b573f65bfd338bc3fe46f42a98de1e` (`69,468,160` cycles).
>   - `ZcashPaymentVerifier` (`0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3`): pinned to v2 NU8 plain `imageId` `0xf3ccc7f740d8c8b609b05414444e50092004fe29ba25296b85d8c19c90dd6c7d` (`69,074,944` cycles).
> - **v3 Accelerated NU8 Guests (`pasta_curves 0.6.4` + `risc0-bigint2 1.4.14`):**
>   - `payment-masked-test-v3`: `imageId` `0xf133ed870b84108e89149e68646e0fe65b3dd5f573ee159af00f13ba801f0796` (`16,341,422` user cycles / `21,495,808` padded `po2=18` prover cycles / `82` segments — **measured `360.9 s` (`6.02 min`) RTX 3060 Ti CUDA STARK prove = `8.62×` wall-clock speedup vs. v2 `3,111.6 s`**, byte-for-byte identical ABI journal).
>   - `payment-test-v3`: `imageId` `0xfadfa5d52e33182904194e79f1bbcbd38c01b0ae610048c867e24190ef246374` (`16,230,312` user cycles / `17` `po2=20` segments — **4.26× fewer user cycles**, byte-for-byte identical ABI journal).
>   - Deploying v3 verifiers requires only deploying fresh immutable `ZcashPaymentVerifier` / `ZcashMaskedPaymentVerifier` instances pointing to the existing ownerless `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`) and `ZcashHeaderRelay` (`0xA3Adfe…EbE0`).

## How to Apply

```bash
# Given a Seam NU8 workspace and crates.io pasta_curves-0.6.4 source:
cp -r /path/to/pasta_curves-0.6.4 zkvm/vendor/pasta_curves
patch -d zkvm/vendor/pasta_curves -p1 < prover/pasta-curves-0.6.4-zkvm/pasta_curves-0.6.4-risc0-bigint2.patch
cargo update --manifest-path zkvm/guest/Cargo.toml -p pasta_curves
cargo update --manifest-path zkvm/guest-masked/Cargo.toml -p pasta_curves
```
