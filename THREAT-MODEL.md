# Zeckout threat model

v1.0 (2026-12-18). Every statement matches the contracts and code; where code is planned the item is marked **[plan]**. Testnet only. Roles and flows:
`docs/SPEC.md` §3.

Actors used below. **public**: anyone reading BSC and Zcash. **counterparty**: the other side of one order (payer for
the opener, opener for the payer). **watcher**: the opener's scanning/signing process (holds the UIVKs of open
orders and the release key). **keeper / feeder**: hold only BSC gas keys. **prover**: whoever builds a witness (holds
one order's UIVK during the run). **lightwalletd**: the light wallet server operator. **auditor**: anyone the
opener chooses to give a viewing key.

## 1. What is protected (Selective Visibility)

The protected property is mostly **unlinkability**: which Zcash transaction paid which BSC order. Zcash transaction
data itself (txid, nullifiers, note commitments, block) is public on Zcash, as for any Zcash transaction; its
plaintext (receiver, value, memo) is not (G10).

| Fact | Public | Counterparty | Watcher | Prover | Lightwalletd | Auditor | How |
|---|---|---|---|---|---|---|---|
| Payer's Zcash address, balance and history | no | no | no | no | no | no | Shielded Ironwood spend; a received note does not name its sender. Wallet, website and network logs are outside this guarantee. |
| Opener's receiver for the order | no | yes | yes | yes | no | if given | Only `keccak256(salt32 \|\| receiver43)` is on BSC; a fresh Zcash account per order. |
| Which Zcash transaction paid which order | no | yes | yes | yes | no | if given | No txid on BSC; the proof hides the transaction and its block. The light wallet server can guess from txid fetches. |
| Zcash transaction data (txid, nullifiers, note commitments, block) | yes | yes | yes | yes | yes | yes | Public Zcash chain data, unlinked to the order. |
| Note plaintext (value, memo, receiver) | no | yes | yes | yes | no | if given | Encrypted note; the order's incoming viewing key decrypts it. |
| ZEC amount, masked order | no | yes | yes | yes | no | if given | BSC stores `M = Z + R mod 2^64`, `R` from the secret salt (Seam journal v2). Public prices or the BSC asset amount may still allow estimates. |
| ZEC amount, plain order | yes | yes | yes | yes | no | yes | Journal v1 publishes the note value; for public price lists only. |
| `paymentRef` | yes | yes | yes | yes | no | yes | Public on BSC; meaningless on Zcash without the decrypted memo. |
| Order on BSC: asset, amount, opener, payee, times, settlement kind, gas payer | yes | yes | yes | yes | yes | yes | Ordinary BSC data; BSC address privacy is out of scope. |
| Opener's ZEC received in total | no | no | yes | no | no | if given | Per-order accounts and masked amounts; order counts and BSC asset totals stay public. |
| Payer's Zcash wallet linked to the payee's BSC address | no | no | no | no | no | no | The opener learns that an order was paid, not the payer's Zcash address; the public sees timing only. A fresh payee address is recommended. |

**What stays public:** BSC addresses of opener, payee and gas payers; the asset and amount on BSC; order count and
times; settlement kind; the anchor header of a proof; for plain orders, the ZEC amount. On Zcash, the existence and
time of every shielded transaction. In our demo, the Zcash txids we list in `evidence.json` are disclosed on purpose
(dedicated demo accounts), which links those demo orders to their transactions (G16).

## 2. Leakage surfaces (BNB Chain privacy whitepaper's five classes)

| Class | Handled? | How | What remains |
|---|---|---|---|
| Identity | Partly | Payer pays from a shielded wallet; BSC never names the payer's Zcash identity | Payee BSC address public; website/IP logs of the opener's checkout |
| Assets and balances | Yes on Zcash | No wrapped ZEC, no bridge deposit; masked amounts | BSC escrowed amounts public |
| Data and credentials | Partly | Spending keys never on watcher/prover machines; salts and UIVKs only in the opener's backend and the payer's browser/prover (G-C: v0.1 wrongly said salts never leave the operator) | The payer's browser holds the salt and UIVK of its order; a compromised browser leaks that order's link |
| Transaction relationships | Mostly | No txid/address on BSC; per-order accounts; masked amounts | Timing (order open → Zcash tx → settlement); lightwalletd sees txid fetches |
| Intent and execution | Partly | Prices are the opener's quote | The order (asset, payee) is a public intent on BSC |

## 3. Trust assumptions

| Trusted role | Sees | Can do if malicious / broken | Effect | Mitigation |
|---|---|---|---|---|
| Opener on the release path | its orders | Release early (own loss) or never release | Payer-enforceable mode: payer proves; opener-trusted mode: payer loses the payment | Mode shown before paying (SPEC §3); UIVK checked before Pay is enabled |
| Opener's claim that it controls the receiver | — | Commit to a receiver it can't spend | Only the opener loses (it can't sweep) | Not enforceable on-chain; an operating assumption (G-A) |
| Release key (hot, release-only) | — | Release open orders to their fixed payees without payment | Opener loses those assets; a payee may profit (G-A) | Per-opener key, `validUntil`, rotation for new orders, `releaseAllowed=false` for high value |
| Watcher | UIVKs of open orders | Sign wrong releases; leak which txs paid which orders | As release key; privacy of open orders | TypeScript watcher enforces BSC relay header finality (on-chain Equihash), double-SHA256 Merkle inclusion, ZIP 244/248 `blockCommitments`, `receiverCommitment`, and fail-closed `verifyTxBinding` — including bundled native Rust `seam verify-witness` CLI delegation (`createSeamCliTxBindingVerifier`, executing the identical Rust statement compiled into the zkVM guest); separate container; no spending keys |
| Lightwalletd | txids fetched, requester IP | Withhold/delay data; serve fake data or pair a real txid with forged payment fields | Delay; fake data or forged note fields paired with a real txid are rejected by `seam verify-witness` + Merkle/`blockCommitments` checks | **Implemented (v3, tip/fork layer):** Shielded Labs **Zero-Indexer v0.2.0** same-height dual-source gRPC-Web tip guard (`ZeroIndexerCrossCheckedScanner`, wired via `ZeckoutWatcherConfig.zeroIndexerGuard`, enforcing `expectedChainName` match, vendor diversity, and `GetBlock(minHeight)` `hash` + `prevHash` equality across `zero.zec.rocks` and `shield.fastz.cash` on mainnet or network-matched endpoints); per-transaction authenticity is independently proven via native Rust `seam verify-witness` + Merkle/`blockCommitments` checked against the BSC relay |
| Prover | one order's UIVK and witness | Leak that order's link | Privacy loss for one order; cannot forge | Payer chooses the prover (requires NVIDIA GPU/CUDA or delegated prover); tmpfs, swap and core dumps off, GPU memory released per run; never sent to remote proving services (Seam refuses Bonsai) |
| RISC Zero 3.1.0 + Groth16 setup | — | Forge proofs if broken | Fake settlements on the proof path | **Live Chain-97 v2 deployment:** Unmodified official RISC Zero `v3.1.0` `RiscZeroGroth16Verifier` (`0xB02f…19e6`, selector `0xe71e6620`, Sourcify `exact_match`), deployed directly without an upgradeable admin router (`no owner, no pause` invariant; redeploy-on-bug policy). `ZcashPaymentVerifier` (`0x3b40…b6A3`) and `ZcashMaskedPaymentVerifier` (`0x62c8…3168`) pin real NU8 guest `imageId`s (`0xf3ccc7f7…6c7d` / `0x738bfeae…de1e`) and allowlist NU8 `0x42E13092`; live Order #1 settled `Settled(PaymentProven)` (`prove` `349,890 gas`, `finalize` `91,475 gas`). |
| Pinned guest (Seam NU8 statement, v6/v7 Ironwood) | — | Soundness bug | Fake settlements | Real NU8 guests built & verified against native statement (`seam-payment` 21/21, `seam-chain` 29/29, `seam-cli` 14/14); real NU8 Order #1 proven on RTX 3060 Ti + Docker wrap and settled on Chain 97. |
| Zcash PoW / `minWork` | — | A heavier private chain with a fake payment | Fake settlements up to open orders' value | `minWork` sized on mainnet; **no testnet value is safe** |
| Relay checkpoint (deployment input; NU8 checkpoint `#4,762,290`) | — | Wrong checkpoint | Relay follows a chain the deployer chose | Each checkpoint compared against public Zcash nodes/explorers and published (`contracts/config/testnet-checkpoint-nu8-v2.json`); anyone can re-check |
| Feeder | — | Stop feeding | Proofs wait; deadlines may pass for unproven payments; pending orders wait up to `stallGrace` (G09) | Anyone can feed; widget refuses Pay when the relay lags more than a threshold; deadlines leave margin |
| Keeper | — | Stop | Delay | Anyone may submit releases and finalize |
| BSC verifier deployment (by us) | — | Wrong parameters or compromised verifier | Liveness loss or need to migrate | Ownerless immutable `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`, Sourcify `exact_match`, zero admin keys); redeploy-on-bug policy for future orders |

## 4. Attackers and attacks

| # | Attacker | Goal | Attack | Defence | Test **[plan]** |
|---|---|---|---|---|---|
| A1 | Payer | Asset without full payment | Wrong address / amount / memo, split notes | Statement: receiver commitment, amount rule (v1 ≥, v2 M equality), paymentRef, one note | `test_prove_rejects*`; Seam K4 |
| A2 | Payer | One payment, two orders | Reuse a proof | paymentRef binds chainid, contract, orderId; one-way status | `test_proofForOtherOrderReverts`, `test_settleOnce` |
| A3 | Anyone | Replay a release | Other order / chain / deployment / expired | EIP-712 domain; struct binds orderId, paymentRef, validUntil; status one-way | `test_releaseSig_*` |
| A4 | Anyone | Front-run settlement | Call first | Recipient fixed at open | `test_anyoneMayFinalize_payeeUnchanged` |
| A5 | Opener | Keep ZEC and the asset | Never release | Payer proves with the UIVK; refund blocked while a valid proof is pending | `test_refundBlockedByPendingProof`, e2e "watcher off" |
| A6 | Opener | Fake UIVK so the payer can't prove | Hand a UIVK for another account | Widget derives the receiver from the UIVK and checks the on-chain commitment before enabling Pay | SDK `uivk-commitment.test.ts` |
| A7 | Opener | Under/over-charge via mask | Publish a wrong M | Widget checks M with salt and amount before paying; contract compares journal M to order M | `mask.test.ts`, `test_maskMismatchReverts` |
| A8 | Opener | Choose the orderId after seeing the payment | — | orderId fixed at open from the opener's nonce; reuse reverts | `test_openNonceReuseReverts` |
| A9 | Payer (LP) | Settle a late payment | Pay after deadline | Anchor header time ≤ deadline; grace only to prove a timely payment | `test_anchorAfterDeadlineReverts` |
| A10 | Miner | Fake payment via private chain | Feed a heavier fork | Most-work relay; `minWork`; pending + `drop` on reorg | Seam relay tests; `test_drop*` |
| A11 | BSC reorg | Change ids after payment | Reorg `open`, release, prove, finalize, refund | Widget waits for BSC finality of `open` before Pay; watcher and keeper act only on finalized BSC blocks; orderId is independent of block data (G-D) | SDK + integration tests |
| A12 | Public | Link payer to order | Timing correlation | Seam §7 anchor-first + random delay advice; masked amounts; measure the real candidate-transaction set in the demo window (count of Ironwood txs between open and anchor), not just time gaps (G-D) | Evidence: candidate-set counts |
| A13 | Public | Learn the receiver | Guess receivers vs commitment | 32-byte CSPRNG salt per order; never in URLs, analytics or logs (G-D) | `test_commitmentNeedsSalt`, log scan |
| A14 | Release-key thief | Drain open orders | Sign releases | Bounded to that key's open orders; cannot refund or redirect; rotation | `test_releaseKeyCannotRefundOrRedirect` |
| A15 | Lightwalletd | Link / fake / starve | Log txid fetches; serve fake tx or pair a real block txid + Merkle proof with forged `{valueZatoshi, memo, receiver43}`; withhold blocks | Fail-closed `verifyTxBinding` (native Rust `seam verify-witness` CLI delegation `createSeamCliTxBindingVerifier`) + Merkle & ZIP 244/248 `blockCommitments` checked against BSC relay headers + **Zero-Indexer v0.2.0 same-height tip/fork guard** (`ZeroIndexerCrossCheckedScanner` wired into `ZeckoutWatcher`, enforcing `GetBlock(minHeight)` `hash`/`prevHash` equality & network match; verifies chain tip/branch rather than raw tx payloads, which are verified by `seam verify-witness`) | `services/watcher/test/watcher.test.ts`, `services/watcher/test/zero-indexer-watcher.test.ts`, `packages/sdk/test/zero-indexer.test.ts` |
| A16 | Token / notify target | Block or re-enter settlement | Revert, re-enter, fee-on-transfer, reject BNB | State before calls; `nonReentrant`; notify in try/catch; exact-transfer check; `finalizeTo`/`refundTo` | `test_reentrancy*`, `test_notifyRevertDoesNotBlock`, `test_feeTokenRefused` |
| A17 | Anyone | Lock a stale pending | Keep an anchor that left the chain | `drop` by anyone; grace reopens | `test_drop*` |
| A18 | Relay starvation | Lock funds | Stop feeding | `stallGrace` on finalize; deadlines with margin; widget lag check | `test_finalizeAfterStallGrace`, `test_proofAfterGrace*` |
| A19 | Stale checkout | Pay an expired / settled order | Old QR or page | Widget re-reads status and deadline before Pay; QR label is only a hint (G19) | SDK test |
| A20 | Partial success | Asset moved but notify failed | Out of gas in notify | Status and asset first; notify best effort; events say which | `test_partialSuccess*` |
| A21 | Opener, after restore | Reuse an account across orders | Backup restore resets counters | Account index = `uint31(keccak256(orderId))`, so a restore recomputes every used index from the opener's public `OrderOpened` events; the SDK refuses an index already used (G-D) | SDK test |
| A22 | Auditor | Learn more than one order | Given a full viewing key | Give per-order UIVKs, not the account-wide key; a UFVK discloses the whole account (G-D) | Doc |

## 5. Problem size from real data

Binance-Peg ZEC (BEP-20 `0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`) on BSC, 2026-12-07 04:28 – 12-18 07:51 UTC
(11.1 days, latest 499,999 Transfer events): 138,408 ZEC (≈ USD 89.5 million at USD 646.44) moved in public across
6,778 addresses; 5,671 transfers above $1,000 and 792 above $10,000; an anonymised ordinary address shows its full ZEC
balance history, 10 counterparties and 224 transfers of 92 other tokens. Method, limits and raw data:
`research/data/binance-peg-zec.md` and `research/data/binance-peg-zec/`.

## 6. Known limits and abuse risks

- **Chain-97 live deployment (v2):** All 6 contracts — including ownerless `RiscZeroGroth16Verifier 3.1.0` (`0xB02f…19e6`, `0xe71e6620`, redeploy-on-bug policy), NU8 `ZcashHeaderRelay` (`0xA3Adfe…EbE0`), `ZcashPaymentVerifier` (`0x3b40…b6A3`), `ZcashMaskedPaymentVerifier` (`0x62c8…3168`), and `ZeckoutOrders` (`0x3b25cD…B56b`) — are live & Sourcify-verified on BSC Testnet (Chain 97). Order #1 (`ProofOnly`, masked `M`) settled trustlessly via real NU8 `0.003 TAZ` (`Settled(PaymentProven)`).
- **Watcher native verification (`seamCliVerifier.ts`):** `createSeamCliTxBindingVerifier` delegates native witness checking directly to `seam verify-witness` (identical Rust statement compiled into the zkVM guest), alongside relay-header Equihash finality, Merkle inclusion, and ZIP 244/248 `blockCommitments`.
- **Browser UIVK & independent verification:** `@zeckout/sdk` bundles a 70 KB `orchard 0.17` Rust/WASM Pallas UIVK deriver (`createWasmUivkDeriver`), and `verify.html#<base64url>` (`X-Frame-Options: DENY`) provides top-level origin isolation (`ZK-RT-12`).
- Testnet proof of work is not economic security.
- Payer-enforceable settlement needs an **Ironwood-only** payment; a wallet that spends old Orchard notes or adds a
  transparent part gets opener-trusted settlement only (shown before paying when detectable).
- A UIVK shows every incoming payment to that order's account; whoever holds it (payer, payer's prover) learns
  that order's payment — by design.
- Relay cost ≈ 626k gas per header → ≈ 0.22 tBNB/day at 0.1 gwei; on mainnet the relay is a shared public good whose
  feeding must be funded.
- Proving needs a GPU; the payer may use Zeckout's public prover (it then learns that order's link).
- Abuse: Zeckout neither adds nor removes compliance steps the parties already have. Selective disclosure is per order
  (UIVK, salt); an account-wide key discloses everything.

## 7. Path to mainnet

- Mainnet runs NU8 since 3,685,000; a production Seam NU8 guest `imageId` must be pinned and proven with a real mainnet payment before a
  mainnet verifier pins it.
- BSC mainnet: a Zcash-mainnet relay (shared, fed ≈3,456 headers/day), audited RISC Zero 3.1.0 verifier deployment, and `minWork` sized to the value of open orders.
- External audit of `ZeckoutOrders`, the NU8 statement port and the watcher.
- NoirWallet mainnet through the same adapter (`zcash:mainnet`).

## 8. Evidence

`evidence.json`: day-1 measurements now; deployments, demo payments, proofs, tests and red-team reports as produced.
