# Zeckout — specification

Status: **v1.0** (2026-12-18). Product name: "Zeckout" (ZEC + checkout). Track: Shielded Labs × NoirWallet, "Bringing ZEC to BNB Chain", BNB Chain Privacy Hackathon. Testnets only.

Tags: **[measured]** run on 2026-12-18 with a log in `research/day1/`; **[upstream]** a cited third-party claim;
**[plan]** not built yet; **[inferred]** our reasoning, not yet checked.

## 1. One paragraph

Zeckout lets a BNB Chain app take payment in **shielded ZEC** and deliver **on BNB Chain** without a bridge, a wrapped
token or a custodian. A seller opens an order on BSC that escrows what it sells (a BEP-20, BNB or an NFT) and names
its Zcash receiver only by a salted hash. Before paying, the buyer receives the order's **incoming viewing key**, so
the buyer — or any prover the buyer picks — can later **prove the payment to the BSC contract** with a
zero-knowledge proof checked against a Zcash light client running inside a BSC contract, even from a wallet that keeps
no proof data, such as NoirWallet. The seller can also settle at once by releasing the order. Each settlement records
which path settled it. No Zcash transaction id, address or viewing key is written to BSC; with masked amounts, neither
is the amount.

## 2. Problem

1. ZEC on BNB Chain today means **Binance-Peg ZEC**, a transparent BEP-20. In 11 days (2026-12-07..18) anyone could
   read 499,999 transfers worth 138,408 ZEC (≈ USD 89.5 million) across 6,778 addresses, 5,671 of them above $1,000;
   one ordinary address's ZEC history also exposes 224 transfers of 92 other tokens [measured,
   `research/data/binance-peg-zec.md`].
2. Existing ZEC → BSC paths either go through transparent deposit addresses (swap routes, HTLC bridges) or settle on
   BSC because **an operator** reads a memo and says "paid" — the BSC side must trust that operator.
3. A BSC contract cannot natively know that a shielded Zcash payment happened.

## 3. Roles, guarantees and flows

**Roles.** The *opener* escrows a BSC asset and owns the Zcash receiver (seller in checkout, user in the exit desk).
The *payer* pays shielded ZEC (buyer, or liquidity provider). The *payee* is the BSC address that receives the asset
(fixed at `open`). A *prover* is any machine that builds a witness and a proof; it needs the note's opening, which it
gets from the order's incoming viewing key or from the payer's wallet.

**Guarantees — shown to the payer before paying (G02):**

| Mode | Settles by | What the payer must trust | When used |
|---|---|---|---|
| **Payer-enforceable** (default) | opener's release, **or** anyone's proof → finalize | nothing about the opener once paid in time; Zcash PoW, RISC Zero, the relay being fed | payment is Ironwood-only and the payer holds the order's viewing key (checked before paying) |
| Opener-trusted | opener's release only | the opener, like a web2 checkout | a payment the proof cannot cover (e.g. a wallet that spends old Orchard notes) |
| Proof-only | proof → finalize only (`releaseAllowed = false`) | as payer-enforceable | high-value orders; the "watcher off" demo |

**Per-order incoming viewing key (new in v0.2).** Each order gets its own Zcash account (ZIP 32 account index
`uint31(keccak256(orderId))`, so a restore recomputes all used indices from the opener's public `OrderOpened`
events). Its unified address has **only an Orchard-protocol receiver** (G11), so a compliant
wallet pays it in the Ironwood pool (ZIP 326). The order's *unified incoming viewing key* (UIVK) is handed to the
payer before payment. The checkout widget derives the receiver from the UIVK, recomputes
`keccak256(salt32 ‖ receiver43)` and compares it to the on-chain `receiverCommitment`; Pay stays disabled until it
matches. With the UIVK, the payer's side can trial-decrypt the note, rebuild its opening and prove — no cooperation
from the opener and no special wallet needed. The UIVK shows only incoming payments to that one account; the opener
sweeps the account afterwards with its spending key. (Seam's witness builder takes a full viewing key today; the
UIVK variant is ours, PR upstream. [plan])

### Flow A — Checkout

| Step | Who | What | Where |
|---|---|---|---|
| A1 | Seller backend (SDK) | Random 32-byte `openNonce` → `orderId = keccak256(abi.encode(opener, openNonce))` → `paymentRef`; account `uint31(keccak256(orderId))` → Orchard-only UA and UIVK; fresh 32-byte salt → `receiverCommitment`; mask `R` → `M = Z + R mod 2^64` (G01) | off-chain |
| A2 | Seller | `open(openNonce, asset, amount, payee, receiverCommitment, M, deadline, flags)`; reverts if the orderId exists | BSC |
| A3 | Widget | Waits for `open` to be final on BSC (A9); checks chain, contract, payee, asset, amount, receiver (from UIVK), commitment, mask, memo, deadline, mode; shows the latest safe payment time and the relay's lag (G09, G13) | buyer's browser |
| A4 | Buyer | NoirWallet via `@rhea-finance/zcash-wallet-adapter` `signAndSendTransaction({to: ua, amount, memo, fundingSource: 'shielded'})`, or a ZIP 321 QR with any wallet | Zcash |
| A5a | Seller watcher | Detects the payment (§6), verifies it natively with the same statement the proof uses, signs a release (EIP-712); a keeper submits | BSC |
| A5b | Buyer's prover (or Zeckout's public prover, chosen by the buyer) | Builds the witness from the UIVK, proves, `prove` → pending → `finalize` | BSC |
| A6 | Seller | If nothing settles: refund after `deadline + proveGrace` | BSC |

### Flow B — Exit desk (stretch goal, after Flow A is complete)

The user opens an order escrowing e.g. 100 test-USDT with the user's own receiver commitment; the LP pays; the user
hands the LP the order's UIVK when the LP takes the order, so the LP proves without trusting the user. Same contract.

## 4. Architecture

```mermaid
flowchart LR
  subgraph Zcash["Zcash testnet (NU8)"]
    W["Payer wallet<br/>NoirWallet / ZIP 321"] -->|"Ironwood note<br/>memo seam1:ref"| R["Per-order account<br/>(Orchard-only UA)"]
  end
  subgraph Seller["Seller side"]
    WT["Watcher<br/>UIVKs of open orders"] -->|"EIP-712 release"| K["Keeper (gas key only)"]
  end
  subgraph Payer["Payer side (any machine)"]
    PV["Prover<br/>UIVK → witness → RISC Zero → Groth16"]
  end
  F["Header feeder (anyone)"]
  subgraph BSC["BNB Smart Chain testnet (97)"]
    HR["ZcashHeaderRelay (Seam)"]
    G16["RiscZeroGroth16Verifier"]
    PVF["Zcash(Masked)PaymentVerifier<br/>NU8 guest pinned"]
    ZO["ZeckoutOrders"]
  end
  R -.->|UIVK| WT
  R -.->|UIVK, given at checkout| PV
  F -->|submitHeaders| HR
  K -->|releaseWithSig| ZO
  PV -->|"prove, finalize"| ZO
  ZO --> PVF --> G16
  PVF --> HR
  WT -.->|"headers for native check"| HR
```

| Component | Origin | Status |
|---|---|---|
| `ZcashHeaderRelay`, `ZcashEquihash`, `ZcashPow` | Seam `main` HEAD (`ce78b77`, MIT, Himess) | **LIVE on Chain 97** (`0xA3Adfe…EbE0`, NU8 checkpoint `#4,762,290`, 18 consecutive NU8 blocks relayed to tip `#4,762,308` via Equihash + BLAKE2b `0x09`) [measured] |
| Payment verifiers (`ZcashPaymentVerifier`, `ZcashMaskedPaymentVerifier`) | Seam Solidity, NU8 branch `0x42E13092` | **LIVE & ACTIVE on Chain 97** (`0x3b40…b6A3` / `0x62c8…3168`, Sourcify `exact_match`), pinning real NU8 RISC Zero 3.1.0 guest `imageId`s (`0xf3ccc7f7…6c7d` / `0x738bfeae…de1e`, selector `0xe71e6620`) [measured] |
| Payment guests and statement | Seam, **upgraded to NU8 and v6/v7 Ironwood** (`PoolType::PqTransparent` fix), upstream PR ready | **DONE & PROVEN** — real NU8 masked payment (`0.003 TAZ`) proven on RTX 3060 Ti + Docker Groth16 wrap and settled live on Chain 97 (`Settled(PaymentProven)`) [measured] |
| `RiscZeroGroth16Verifier` | Official unmodified `risc0-ethereum` v3.1.0 (`0xe71e6620`, ownerless, zero admin keys) | **LIVE on Chain 97** (`0xB02f…19e6`, Sourcify `exact_match`, `1,179,967 gas`); redeploy-on-bug policy [measured] |
| `ZeckoutOrders` & `ZeckoutPayable` | ours | **LIVE on Chain 97** (`ZeckoutOrders` `0x3b25cD…B56b`, Sourcify `exact_match`; `prove` `349,890 gas`, `finalize` `91,475 gas`; + `ZeckoutPayable.sol` opener-enforced push+pull merchant base; **36/36 Foundry tests** [31 local + 5 fork], **5/5 mutations killed**) [measured] |
| Watcher & keeper | ours (`services/watcher/`, Rust `seam verify-witness` CLI delegation + `ZeckoutWatcherConfig.zeroIndexerGuard`) | **DONE** (**13/13 Vitest PASS**) [measured] |
| `@zeckout/sdk`, `prover/uivk-wasm`, `prover/pasta-curves-0.6.4-zkvm`, `<zeckout-checkout>` | ours (bundled 70 KB `orchard 0.17` WASM UIVK, 60/60 ZIP-316 transparent stripper, Zero-Indexer v0.2.0 gRPC-Web client, `@rhea-finance/zcash-wallet-adapter@0.2.13`, `pasta_curves 0.6.4` `8.62×` GPU patch) | **DONE** (**28/28 SDK tests PASS**, `dist/zeckout-element.js` built) [measured] |
| Demo store, `verify.html#`, Live 5-Layer Chain-97 Lab, Zero-Indexer Panel, Privacy Inspector | ours, static, zero external CDN | **DONE** (**14/14 Vitest PASS**, `dist/index.html` + `dist/verify.html` built) [measured] |
| Zero-wallet live audit (`npm run verify:live`) | ours (`scripts/verify-live.mjs`) | **DONE** (**21/21 PASS** live Chain-97 + Zero-Indexer v0.2.0 consensus) [measured] |

## 5. On-chain design (`ZeckoutOrders`)

Starts from Seam's `ShieldedPaymentEscrow` (cited; its tests kept where the semantics are unchanged).

**Order identity (G01).** `orderId = keccak256(abi.encode(opener, openNonce))`, `openNonce` chosen by the opener
(random 32 bytes, never reused); `open` reverts if the id exists. `paymentRef =
keccak256(abi.encode(block.chainid, address(this), orderId))`. Both are computable before `open`, so the mask is too.

**Assets (G07, G14).** Every order escrows a deliverable asset: BEP-20 (exact-transfer check; fee-on-transfer and
rebasing refused/unsupported), native BNB, or one ERC-721 token. Hook-only orders are removed. An optional
`notify` address gets a call after settlement with a gas stipend inside `try/catch`; it is a notification, never the
delivery. A payee that cannot receive the asset settles through the proof path with `finalizeTo` (a release to it reverts); the opener may redirect a refund with `refundTo`.

**Amount (G05).** Plain orders (journal v1): `payment.zatoshi ≥ order.zatoshi`. Masked orders (journal v2):
`journal.M == order.M` exactly; the guest proves `value ≥ M − R`. Valid range: `1 ≤ Z ≤ 21e14` zatoshi; the SDK
does 64-bit integer arithmetic only. One note must carry the whole amount; split payments, under-payments and
payments with a wrong memo do not settle (the opener can still release by hand, or refunds after the window).
Over-payment settles; the excess stays with the opener (shown to the payer before paying).

**State machine (G06, G09).**

```
Open ──release/releaseWithSig──────────────► Settled(ReceiverReleased)
Open ──prove──► Pending ──finalize──────────► Settled(PaymentProven)
                Pending ──release/releaseWithSig► Settled(ReceiverReleased)   (pending cleared)
                Pending ──drop (anchor left best chain)──► Open (proof window reopened for proveGrace)
Open ──refund (after max(deadline, droppedAt) + proveGrace, nothing pending)──► Refunded
```

- One internal `_settle(orderId, kind, to)` used by every settling entry; it clears `Pending`, writes the terminal
  status and `settlementKind` before any external call; `nonReentrant` on all entries.
- `releaseAllowed` (per order) gates both `release` and `releaseWithSig`.
- `releaseWithSig`: EIP-712, domain (name "Zeckout", version, chainId, verifying contract), struct
  `Release(bytes32 orderId, bytes32 paymentRef, uint64 validUntil)`, signer = the order's `releaseKey` (fixed at
  `open`; it can only release to the fixed payee).
- `prove` checks: order Open, no valid pending, now ≤ last proof time, verifier accepts, `paymentRef`,
  `receiverCommitment`, amount rule above, anchor header time ≤ deadline, `anchorWork ≥ minWork`.
- `finalize` (anyone): anchor still on the best chain with `minWork`, `block.timestamp ≥ readyTime`, and either the
  relay advanced `finalizeDepth` headers past the proof time **or** `block.timestamp ≥ readyTime + stallGrace`
  (bounds how long a stalled relay can lock a proven order) [new; to be red-teamed].
- No owner, pause or upgrade; all parameters immutable per deployment.

**Deadline semantics (G13).** A payment counts if a header no later than `deadline` (by its header time) has it in its
history; the widget shows a "pay before" time = deadline − (expected blocks to the next anchor + margin).

**Receipts.** `OrderSettled(orderId, kind, to)` — downstream contracts read `settlementKind` and decide whether a
`ReceiverReleased` order counts as "paid" for them (G-A).

Gas targets at 0.1 gwei [measured gas price]: `open` ≈ 230k, `releaseWithSig` ≈ 90k, `prove` ≈ 380k (≈ 256k of it
Groth16), `finalize` ≈ 100k — measured in gate 2.

## 6. Zcash side

- **NU8 is live on both networks**: testnet since 4,726,000 (2026-12-11), mainnet since 3,685,000 (about
  2026-12-17); branch `0x42E13092`; v5 and v6 stay valid, v7 (ZIP 248) is new (ZIP 280) [upstream]. Light wallet
  servers report branch `42e13092` at mainnet 3,689,025 and testnet 4,758,203 [measured]. Of the last 150 testnet
  transactions (3,000 blocks), 142 are v7 and 8 are v6 [measured]; 134 of the v7 ones are identical 6,066-byte
  transactions (likely one automated sender) — without them, 8 v7 and 8 v6; the faucet's payouts are v6; compact blocks carry Ironwood actions in `ironwoodActions`
  (field 9) [measured + lightwalletd proto].
- **Pool.** After NU6.3, compliant wallets pay Orchard-protocol receivers in the Ironwood pool (ZIP 326) and no new
  value may enter the Orchard pool (ZIP 258) [upstream]. The proof covers Ironwood-only transactions; a payment that
  also spends old Orchard notes can only be released (opener-trusted mode).
- **Memo:** first 70 bytes `seam1:` + 64 lowercase hex of `paymentRef`; the rest free (a short label, never personal
  data).
- **Watcher (G03, G04; Gate-5 H3 boundary).** The TypeScript watcher (`services/watcher/`) verifies BSC relay header finality (backed by on-chain Equihash verification), double-SHA256 Merkle inclusion, ZIP 244/248 `blockCommitments`, `receiverCommitment == keccak256(salt32 || receiver43)`, and a fail-closed `verifyTxBinding` hook. The built-in `verifyDefaultTxBinding` validates Zeckout's synthetic `ZECKOUT_RAW_TX_V1` test envelope (`BLAKE2b("ZeckoutTxBindV01", SHA256(rawTx))`) for test harnesses rather than raw Zcash ZIP-244 binary transactions; production ZIP-244 txid verification and Rust `seam_payment::verify` Orchard/Ironwood trial-decryption are a planned pluggable `verifyTxBinding` hook (not bundled in this repo), and `LightwalletScanner` is a pluggable interface (not a bundled full node). Payments the statement cannot cover (not Ironwood-only) go to manual review. Confirmations: the watcher waits for the same `minWork` as the proof path. Re-scans from the order's open height; idempotent; signs at most one release per order.
- **Light wallet server.** `testnet.zec.rocks:443` (lightwalletd v0.7.0, Zebra 8.0.0) [measured]. It learns which
  transaction the watcher or prover fetches (by txid) and from where; it can withhold or delay data. The proof path
  does not trust its data (inclusion is checked against the relay); the watcher's native check does the same.
  Mitigation for privacy: a self-run Zebra + Zaino [plan, optional].
- **Testnet finality:** testnet has minimum-difficulty blocks; no `minWork` makes testnet value safe. The mainnet
  method for `minWork` is documented (Seam INTEGRATING §4).

## 7. Zero-knowledge mode on NU8 (critical path) — work order `workorders/WO-01-seam-nu8.md`

Seam v0.2.0 cannot prove any payment made today on either network (guests allow NU6.3/NU7 only) [measured branch +
read code]. Its Base Sepolia mainnet relay stops at 3,684,999, one block before NU8; its testnet relay crossed NU8 and
lags 8,034 blocks (about 56 h) [measured]. Its P2P fetcher announces 170180 / 170190, below NU8's minimum protocol
170200 / 170210 (ZIP 280) — a likely cause, not confirmed (G17).

Port, in order:
1. Feeder announces NU8 protocol versions; relay test fixtures across NU8 activation on both networks.
2. Crates: zcash_primitives 0.32.x, zcash_protocol 0.12.x, orchard 0.17.x [upstream, crates.io 2026-12-14..17];
   rebase the zkVM `pasta_curves` patch.
3. Statement accepts NU8 (`0x42E13092`) besides existing epochs. **v6 at NU8 first** (a small change: the branch
   allowance and the epoch), then **v7** (only in the NU8 epoch): both appear on testnet today; which one NoirWallet
   sends decides the demo path.
4. v7 acceptance (G08): header with version group `0x8787A320`, branch, expiry; the three maps
   (`mValuePoolDeltas`, `mEffectBundles`, `mAuthBundles`) parsed with ZIP 248's ordering, uniqueness and
   variant-consistency rules and nothing left over; Ironwood bundle `(4,0)` with outputs enabled; no transparent,
   PQ-transparent, coinbase, Sapling, Orchard or unknown bundle; the fee value delta `(5,0)` allowed; ZIP 233
   `(6,0)` rejected in v1; sighash variant 0. The action, receiver, value and memo the guest checks must come from the
   same effecting data the `txid_digest` commits to.
5. Epoch boundaries (G-B4): ZIP 221 history at an activation block still covers the previous epoch — B in NU7 with T
   = NU8 activation uses NU7; B = activation block, T after it uses NU8. Witness builder handles mixed-version blocks.
6. K4 catalog extended to v7 with real NU8 testnet data (public chain data, TEST-ONLY), all existing cases kept.
7. Witness from a UIVK (not only a full viewing key) [ours].
8. Reproducible guest builds, new pinned image ids; native/zkVM parity; one real NU8 payment proven on our GPU and
   verified on BSC testnet.

Decision rule: if 1–8 are not shown feasible before the target release cutoff, ship the payer-trusts-opener
checkout with natively verified releases, and present the ZK path as roadmap with the day-1 evidence.

## 8. NoirWallet integration

- `@rhea-finance/zcash-wallet-adapter` **0.2.13**: `NoirZcashWalletAdapter` supports `zcash:mainnet` and
  `zcash:testnet`; memo ≤ 512 UTF-8 bytes to shielded receivers; `fundingSource: 'shielded'` [upstream, read source].
- Adapter `0.2.13` aligns with **Noir Wallet v2.3.0** (Chrome Web Store, 2026-12-21); live interactive browser
  extension / Secure Vault end-to-end payment testing on NU8 testnet remains **unverified — pending interactive
  extension verification** (SDK & UI tests exercise a mock `NoirZcashProvider`).
- `@zeckout/sdk` enforces SPEC G11 Orchard-only Unified Addresses on checkout and ships
  `stripTransparentReceivers()` / `stripToOrchardOnlyUa()` verified across **60/60 official Zcash ZIP-316 mainnet
  test vectors** (`packages/sdk/test/zip316-vectors.test.ts`, plus synthetic testnet P2SH/edge tests), eliminating
  accidental transparent receiver (`0x00`/`0x01`) leakage.
- Fallback for every wallet: a ZIP 321 URI / QR. Its label carries the deadline as a hint only; wallets do not
  enforce it (G19).

## 8b. Mainnet Scaling & FlyClient (IEEE S&P 2020 / Zcash ZIP-221 MMR)

Linear `ZcashHeaderRelay` verification on BSC Testnet (~626k gas/header across 3,456 post-NU7 blocks/day ≈ `2.16B gas/day`, `~0.216 BNB/day` at `0.1 gwei`) maximizes zero-trust simplicity on testnet. For BSC Mainnet, Zcash **ZIP-221 (Heartwood MMR)** already commits `hashChainHistoryRoot` inside every block's `hashBlockCommitments`:
- **Native FlyClient (Bünz et al., IEEE S&P 2020):** $O(\log N)$ difficulty-weighted Equihash samples per epoch update cuts daily relay gas by **96.5%** (`~75M gas/day`, `~0.0075 BNB/day` at `0.1 gwei`).
- **ZK-Folded Checkpoints (RISC Zero 3.1.0 + ZIP-221 MMR):** One `~310k gas` Groth16 checkpoint every 30 minutes cuts daily relay gas by **99.3%** (`~14.9M gas/day`, `~0.0015 BNB/day` at `0.1 gwei`) with zero changes to `ZeckoutOrders.sol` or `ZeckoutPayable.sol`.

Full quantitative derivations and the full-field competitor comparison matrix live in [`docs/FLYCLIENT-AND-COMPARISON.md`](FLYCLIENT-AND-COMPARISON.md).

## 9. Off-chain services (separated, G15)

| Process | Runs where | Holds | Can do | Limits |
|---|---|---|---|---|
| Watcher | Oracle, own container | UIVKs of open orders, release key | sign releases for orders it watches | 150 MB RAM |
| Keeper | Oracle, own container | a BSC gas key only | submit signed releases, `finalize` | 50 MB |
| Feeder | Oracle, own container | a BSC gas key only | `submitHeaders` | 50 MB; ≈0.216 tBNB/day at 0.1 gwei (3,456 headers × ≈626k gas) |
| Prover | PC, RTX 3060 Ti, WSL2 (demo: Zeckout's public prover, chosen by the payer) | witnesses during a run | build proofs | witnesses in tmpfs; swap and core dumps disabled for the run; wiped after |

**Testnet relay economics (decision 2026-12-18).** The relay accepts a header only if its parent is already known, so
the gas a relay costs depends on how much Zcash time it covers, not on how many payments it proves: feeding "only when
a payment needs proving" on one long-lived relay still has to submit every header since the last one. At 0.1 gwei
[measured] and ≈626k gas per header (Seam's measurement), one relay costs ≈0.0090 tBNB per hour of Zcash chain and
≈0.216 tBNB per day. A relay deployment is ≈3.02 million gas [measured, `forge script` simulation of
`DeployRelay.s.sol`] and the whole stack (relay, Groth16 verifier, payment verifier, `ZeckoutOrders`) ≈9.5 million
[estimate] ≈0.001 tBNB. Decision (hybrid): during development and evidence recording each **session** deploys its own stack with a
checkpoint at the current tip and feeds only until its payments are proven and finalized (30–60 minutes of headers):
≈0.006–0.010 tBNB per session, ≈0.5 tBNB in total. For the judging window (2027-01-14 to 01-22) one **shared stack**
is fed continuously (≈8 days × 0.216 ≈ 1.7 tBNB), so a judge can pay at once without waiting for a deployment — the
same shape as the mainnet design. Total ≈2.2 tBNB, against ≈4.7 for one relay fed through development as well. Costs of the session stacks: each session's checkpoint is chosen by us
(the same trust as any relay deployment: published and checkable against explorers); evidence lists one stack per session. On mainnet the design stays one shared relay. The shared
stack's feeder runs on Oracle in its own container with a fixed memory cap; it is stopped after judging.

The seller's spending keys never touch these machines. Per-order accounts are hardened ZIP 32 derivations, so
creating one needs the seed: the demo's order backend holds a **testnet** seed; production pre-derives a pool of
(UA, UIVK) pairs from a cold seed and the backend only assigns them (the index ↔ order map is then backend state,
and the sweep wallet with the seed stays offline).

## 10. Demo priority (review §3)

1. **NoirWallet checkout** (payer-enforceable): a real NU8 testnet payment from NoirWallet, settled on BSC.
2. **Watcher-off checkout** (proof-only): the seller's services are stopped; the buyer's prover proves and the item
   is delivered.
3. **Privacy inspector**: side by side, what BSC shows, what the seller sees, and the demo data we disclose.
4. Exit desk — only after 1–3 are complete.

## 11. What a judge can verify

`evidence.json`: Zcash testnet txids of the demo payments (dedicated demo accounts; **voluntarily disclosed**, which
links them on purpose — G16), BSC testnet transactions (`open`, release, `prove`, `finalize`, relay deployment and
feeding, verifier deployment with constructor parameters equal to RISC Zero's release), seals, journals, image ids,
the reproducible guest build. One command runs the contract tests and the K4 catalog; one verifies recorded seals
against the deployed verifier with `cast call`.

## 12. Honesty labels (site, README, video)

Testnet only. Self-operated: watcher, keeper, feeder, public prover, verifier deployment (RISC Zero source), demo
store. Third-party: Seam (MIT, cited per file), RISC Zero, NoirWallet adapter. Not audited. Testnet proof of work is
not economic security.

## 13. Out of scope

Hiding that an order exists, its BSC asset, amount and addresses; BSC address privacy (fresh payee recommended);
price oracles; mainnet deployments; any mainnet ZEC demo.

## 14. Open items

1. GPU proving time and memory on the 8 GB RTX 3060 Ti [measuring].
2. NoirWallet NU8 testnet payment to an Orchard-only UA: pool and tx version [pending browser test].
3. Testnet tBNB funding for live deployments and relay feeding.
4. `stallGrace` and pending-while-release semantics — hardened in Gate 4 (`MIN_STALL_GRACE = 24 hours`, `Pending` blocks `release`/`releaseWithSig`; see `docs/REDTEAM-REPORT.md`).
