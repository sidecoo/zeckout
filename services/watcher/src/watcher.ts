import {
  bytesEqual,
  computeReceiverCommitment,
  normalizeAddress,
  parsePaymentMemo,
  type Address,
  type Bytes32,
} from '@zeckout/sdk';
import {
  normalizeTxidToBytes32,
  verifyBlockCommitments,
  verifyDefaultTxBinding,
  verifyTxMerkleRoot,
} from './inclusion.js';
import { createMemoryLogger, type SafeLogger } from './redaction.js';
import type { ReleaseSigner } from './signer.js';
import type { WatcherStateStore } from './store.js';
import {
  createZeroIndexerCrossCheckedScanner,
  type ZeroIndexerCrossCheckedScannerOptions,
} from './zeroIndexer.js';
import {
  NU8_BRANCH_ID,
  type CompactBlockHit,
  type DecryptedNote,
  type EvaluationOutcome,
  type LightwalletScanner,
  type OnChainOrderStatusReader,
  type RelayInclusionReader,
  type SignedReleasePayload,
  type TxBindingVerifier,
  type WatchedOrder,
} from './types.js';

export interface ZeckoutWatcherConfig {
  chainId: number;
  verifyingContract: Address;
  minWork: bigint;
  /** Allowed Zcash consensus branch IDs (default: [NU8_BRANCH_ID = 0x42e13092]). */
  allowedBranchIds?: readonly number[];
  /** Allowed Zcash transaction versions (default: [6, 7] per Day-1 NU8 testnet measurement). */
  allowedTxVersions?: readonly number[];
  /** Validity TTL in seconds for generated EIP-712 Release signatures. Default 900s. */
  releaseTtlSeconds?: number;
  scanner: LightwalletScanner;
  /**
   * Optional Shielded Labs Zero-Indexer v0.2.0 same-height dual-source tip guard (THREAT-MODEL A15).
   * When set, `ZeckoutWatcher` automatically wraps `scanner` in `ZeroIndexerCrossCheckedScanner`.
   */
  zeroIndexerGuard?: ZeroIndexerCrossCheckedScannerOptions;
  relayReader: RelayInclusionReader;
  signer: ReleaseSigner;
  /** Optional durable atomic state store surviving process crash/restart (ZK-RT-06). */
  stateStore?: WatcherStateStore;
  /** Optional live finalized BSC status reader (TM A11, ZK-RT-06). */
  orderStatusReader?: OnChainOrderStatusReader;
  /**
   * Cryptographic verifier binding `note.rawTx` to `hit.txid` and `{valueZatoshi, memo, receiver43}` (Gate-5 H3).
   * Defaults to strict built-in `verifyDefaultTxBinding`; production Rust deployments plug in
   * `seam_payment::verify` (Orchard/Ironwood trial decryption + ZIP 244/248 txid digest).
   */
  verifyTxBinding?: TxBindingVerifier;
  logger?: SafeLogger;
  nowSeconds?: () => number;
}

/**
 * Seller-side Zcash payment watcher (SPEC §6 G03/G04, §9 G15, hardened per ZK-RT-01/06/07 & Gate-5 H3):
 * - Scans compact blocks (Ironwood field 9) from each order's `openHeight` via pluggable `LightwalletScanner`
 * - Verifies hit/note consistency, cryptographic raw-transaction binding (`verifyTxBinding`),
 *   Merkle inclusion against `relay.merkleRoot` (Equihash-verified on BSC `ZcashHeaderRelay`),
 *   ZIP 244/248 `blockCommitments`, `minWork`, deadline, and `receiverCommitment == keccak256(salt32 || note.receiver43)`
 * - Re-reads live finalized BSC order status when configured; recovers from expired keeper signatures
 * - Persists signed releases atomically via `WatcherStateStore` and isolates per-order poll errors
 * - Never logs plaintext UIVKs, salts, private keys, or Zcash addresses.
 */
export class ZeckoutWatcher {
  private readonly cfg: Required<
    Pick<
      ZeckoutWatcherConfig,
      'chainId' | 'verifyingContract' | 'minWork' | 'allowedBranchIds' | 'allowedTxVersions' | 'releaseTtlSeconds'
    >
  > &
    Pick<ZeckoutWatcherConfig, 'scanner' | 'relayReader' | 'signer' | 'stateStore' | 'orderStatusReader'> & {
      verifyTxBinding: TxBindingVerifier;
      logger: SafeLogger;
      nowSeconds: () => number;
    };

  private readonly signedOrders = new Map<string, SignedReleasePayload>();
  private readonly orders = new Map<string, WatchedOrder>();

  constructor(config: ZeckoutWatcherConfig) {
    const effectiveScanner = config.zeroIndexerGuard
      ? createZeroIndexerCrossCheckedScanner(config.scanner, config.zeroIndexerGuard)
      : config.scanner;
    this.cfg = {
      chainId: config.chainId,
      verifyingContract: normalizeAddress(config.verifyingContract),
      minWork: config.minWork,
      allowedBranchIds: config.allowedBranchIds ?? [NU8_BRANCH_ID],
      allowedTxVersions: config.allowedTxVersions ?? [6, 7],
      releaseTtlSeconds: config.releaseTtlSeconds ?? 900,
      scanner: effectiveScanner,
      relayReader: config.relayReader,
      signer: config.signer,
      ...(config.stateStore ? { stateStore: config.stateStore } : {}),
      ...(config.orderStatusReader ? { orderStatusReader: config.orderStatusReader } : {}),
      verifyTxBinding: config.verifyTxBinding ?? verifyDefaultTxBinding,
      logger: config.logger ?? createMemoryLogger().logger,
      nowSeconds: config.nowSeconds ?? (() => Math.floor(Date.now() / 1000)),
    };

    if (this.cfg.stateStore) {
      for (const [key, rel] of this.cfg.stateStore.loadSignedReleases().entries()) {
        this.signedOrders.set(key, rel);
      }
    }
  }

  registerOrder(order: WatchedOrder): void {
    const key = order.orderId.toLowerCase();
    this.orders.set(key, order);
    this.cfg.logger.info('Registered watched order', {
      orderId: order.orderId,
      mode: order.mode,
      openHeight: order.openHeight,
    });
  }

  hasSigned(orderId: Bytes32): boolean {
    return this.signedOrders.has(orderId.toLowerCase());
  }

  getSignedRelease(orderId: Bytes32): SignedReleasePayload | undefined {
    return this.signedOrders.get(orderId.toLowerCase());
  }

  async pollOnce(): Promise<EvaluationOutcome[]> {
    const tipHeight = await this.cfg.scanner.getLatestHeight();
    const outcomes: EvaluationOutcome[] = [];

    for (const order of this.orders.values()) {
      try {
        const outcome = await this.evaluateOrder(order, tipHeight);
        outcomes.push(outcome);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'unknown_evaluation_error';
        this.cfg.logger.error('Per-order evaluation failed (isolated)', {
          orderId: order.orderId,
          error: reason,
        });
        outcomes.push({ status: 'error', orderId: order.orderId, reason });
      }
    }
    return outcomes;
  }

  async evaluateOrder(order: WatchedOrder, tipHeight: number): Promise<EvaluationOutcome> {
    const key = order.orderId.toLowerCase();
    const now = BigInt(this.cfg.nowSeconds());

    // Live finalized on-chain status check (TM A11, ZK-RT-05, ZK-RT-06)
    const liveStatus = this.cfg.orderStatusReader
      ? await this.cfg.orderStatusReader.getFinalizedOrderStatus(order.orderId)
      : order.status;

    if (liveStatus !== 'Open') {
      return { status: 'ignored', orderId: order.orderId, reason: `order_status_${liveStatus}` };
    }

    // Idempotent while existing signature is still unexpired; re-signs if keeper outage caused expiry (ZK-RT-06)
    const existing = this.signedOrders.get(key);
    if (existing && now <= existing.validUntil) {
      return { status: 'already_signed', orderId: order.orderId };
    }

    if (order.mode === 'ProofOnly') {
      return { status: 'ignored', orderId: order.orderId, reason: 'proof_only_mode' };
    }
    if (normalizeAddress(order.releaseKey) !== normalizeAddress(this.cfg.signer.address)) {
      return { status: 'ignored', orderId: order.orderId, reason: 'release_key_mismatch' };
    }
    if (tipHeight < order.openHeight) {
      return { status: 'ignored', orderId: order.orderId, reason: 'chain_below_open_height' };
    }

    const hits = await this.cfg.scanner.scanCompactHits(order.openHeight, tipHeight, order);
    let lastReason = 'no_matching_note';

    for (const hit of hits) {
      if (!hit.hasIronwoodActions) {
        lastReason = 'no_ironwood_actions';
        continue;
      }
      if (!this.cfg.allowedBranchIds.includes(hit.branchId)) {
        lastReason = `disallowed_branch_0x${hit.branchId.toString(16)}`;
        continue;
      }
      if (!this.cfg.allowedTxVersions.includes(hit.txVersion)) {
        lastReason = `disallowed_tx_version_${hit.txVersion}`;
        continue;
      }

      const note = await this.cfg.scanner.fetchAndDecryptNote(hit, order.uivk);
      if (!note) {
        lastReason = 'trial_decryption_miss';
        continue;
      }

      const check = await this.verifyNoteNative(order, hit, note);
      if (check.kind === 'manual_review') {
        this.cfg.logger.warn('Order payment routed to manual review', {
          orderId: order.orderId,
          blockHeight: note.blockHeight,
          reason: check.reason,
        });
        return { status: 'manual_review', orderId: order.orderId, reason: check.reason };
      }
      if (check.kind === 'reject') {
        lastReason = check.reason;
        continue;
      }

      // All native statement + receiverCommitment + Merkle/blockCommitments relay checks passed -> sign EIP-712 Release!
      const validUntil = BigInt(this.cfg.nowSeconds() + this.cfg.releaseTtlSeconds);
      const release = await this.cfg.signer.signRelease({
        chainId: this.cfg.chainId,
        verifyingContract: this.cfg.verifyingContract,
        orderId: order.orderId,
        paymentRef: order.paymentRef,
        validUntil,
        verifiedBlockHeight: note.blockHeight,
      });

      this.signedOrders.set(key, release);
      this.cfg.stateStore?.saveSignedRelease(key, release);
      this.cfg.logger.info('Signed EIP-712 release for verified shielded payment', {
        orderId: order.orderId,
        blockHeight: note.blockHeight,
        validUntil: validUntil.toString(),
      });
      return { status: 'signed', release };
    }

    return { status: 'ignored', orderId: order.orderId, reason: lastReason };
  }

  private async verifyNoteNative(
    order: WatchedOrder,
    hit: CompactBlockHit,
    note: DecryptedNote,
  ): Promise<{ kind: 'accept' } | { kind: 'reject'; reason: string } | { kind: 'manual_review'; reason: string }> {
    // 0. Compact-hit <-> full-note binding & scan height guard (ZK-RT-01)
    if (
      note.blockHash.toLowerCase() !== hit.blockHash.toLowerCase() ||
      note.txid.toLowerCase() !== hit.txid.toLowerCase() ||
      note.blockHeight !== hit.height ||
      note.txVersion !== hit.txVersion ||
      note.branchId !== hit.branchId ||
      note.actionIndex !== hit.actionIndex
    ) {
      return { kind: 'reject', reason: 'hit_note_mismatch' };
    }
    if (note.blockHeight < order.openHeight) {
      return { kind: 'reject', reason: 'note_before_open_height' };
    }

    // 1. Cryptographic raw-transaction binding (Gate-5 H3):
    //    Binds {valueZatoshi, memo, receiver43, txVersion, branchId, actionIndex, ironwoodOnly}
    //    to rawTx and hit.txid BEFORE trusting any note field or routing to manual review.
    if (!(note.rawTx instanceof Uint8Array) || note.rawTx.length === 0) {
      return { kind: 'reject', reason: 'missing_raw_tx_binding' };
    }
    let txBound = false;
    try {
      txBound = await this.cfg.verifyTxBinding(note.rawTx, hit, note, order);
    } catch {
      txBound = false;
    }
    if (!txBound) {
      return { kind: 'reject', reason: 'tx_binding_verification_failed' };
    }

    // 2. Verify header finality AND cryptographic Merkle + blockCommitments inclusion against BSC relay (ZK-RT-01 / TM A15)
    const relayState = await this.cfg.relayReader.getHeaderState(note.blockHash);
    if (!relayState.inBestChain) {
      return { kind: 'reject', reason: 'block_not_in_relay_best_chain' };
    }
    if (relayState.confirmationWork < this.cfg.minWork) {
      return { kind: 'reject', reason: 'insufficient_confirmation_work' };
    }
    if (relayState.headerTime > order.deadline) {
      return { kind: 'reject', reason: 'block_header_after_deadline' };
    }

    const proof = note.inclusionProof;
    if (!proof) {
      return { kind: 'reject', reason: 'missing_inclusion_proof' };
    }
    let normalizedNoteTxid: Bytes32;
    try {
      normalizedNoteTxid = normalizeTxidToBytes32(note.txid);
    } catch {
      return { kind: 'reject', reason: 'invalid_note_txid' };
    }
    if (proof.txidHash.toLowerCase() !== normalizedNoteTxid.toLowerCase()) {
      return { kind: 'reject', reason: 'inclusion_proof_txid_mismatch' };
    }
    if (!verifyTxMerkleRoot(proof.txidHash, proof.merkleBranch, relayState.merkleRoot)) {
      return { kind: 'reject', reason: 'merkle_inclusion_proof_invalid' };
    }
    if (!verifyBlockCommitments(proof, relayState.blockCommitments)) {
      return { kind: 'reject', reason: 'block_commitments_mismatch' };
    }

    // 3. Memo must strictly match `seam1:<64 lowercase hex paymentRef>`
    const parsedRef = parsePaymentMemo(note.memo);
    if (!parsedRef) {
      return { kind: 'reject', reason: 'invalid_memo_format' };
    }
    if (parsedRef.toLowerCase() !== order.paymentRef.toLowerCase()) {
      return { kind: 'reject', reason: 'memo_payment_ref_mismatch' };
    }

    // 4. Consensus branch & transaction shape
    if (!this.cfg.allowedBranchIds.includes(note.branchId)) {
      return { kind: 'reject', reason: 'branch_not_allowed' };
    }
    if (!this.cfg.allowedTxVersions.includes(note.txVersion)) {
      return { kind: 'reject', reason: 'tx_version_not_allowed' };
    }

    // 5. Receiver commitment binding: keccak256(salt32 || note.receiver43) == order.receiverCommitment (ZK-RT-01)
    if (!(note.receiver43 instanceof Uint8Array) || note.receiver43.length !== 43) {
      return { kind: 'reject', reason: 'invalid_receiver43_length' };
    }
    let computedCommitment: Bytes32;
    try {
      computedCommitment = computeReceiverCommitment(order.saltHex, note.receiver43);
    } catch {
      return { kind: 'reject', reason: 'invalid_order_salt' };
    }
    if (computedCommitment.toLowerCase() !== order.receiverCommitment.toLowerCase()) {
      return { kind: 'reject', reason: 'receiver_commitment_mismatch' };
    }
    if (order.expectedReceiver43 && !bytesEqual(note.receiver43, order.expectedReceiver43)) {
      return { kind: 'reject', reason: 'receiver43_mismatch' };
    }

    // 6. Single note amount must cover expectedZatoshi
    if (note.valueZatoshi < order.expectedZatoshi) {
      return { kind: 'reject', reason: 'underpaid_note' };
    }

    // 7. Ironwood-only requirement (SPEC §6: non-Ironwood-only goes to manual review)
    if (!note.ironwoodOnly) {
      return { kind: 'manual_review', reason: 'non_ironwood_only_tx' };
    }

    return { kind: 'accept' };
  }
}
