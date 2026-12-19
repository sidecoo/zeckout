import type { Address, Bytes32, Hex, OrderMode, OrderStatus } from '@zeckout/sdk';

export const NU8_BRANCH_ID = 0x42e13092;
export const DEFAULT_TESTNET_LIGHTWALLETD = 'https://testnet.zec.rocks:443';
export const DEFAULT_BSC_TESTNET_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
export const BSC_TESTNET_CHAIN_ID = 97;

export interface WatchedOrder {
  orderId: Bytes32;
  paymentRef: Bytes32;
  opener: Address;
  payee: Address;
  mode: OrderMode;
  status: OrderStatus;
  masked: boolean;
  /** Required minimum payment in zatoshi (known to seller/watcher). */
  expectedZatoshi: bigint;
  receiverCommitment: Bytes32;
  /** 32-byte per-order commitment salt (never logged; used to verify note.receiver43 -> receiverCommitment, ZK-RT-01). */
  saltHex: Bytes32;
  /** Optional explicit expected 43-byte Orchard receiver for additional byte-for-byte check. */
  expectedReceiver43?: Uint8Array;
  deadline: bigint;
  releaseKey: Address;
  /** Zcash block height when the order opened (scan start height). */
  openHeight: number;
  /** Per-order UIVK (never logged; held in memory only for trial decryption). */
  uivk: string;
}

export interface CompactBlockHit {
  height: number;
  blockHash: Bytes32;
  blockTime: number;
  txid: string;
  txVersion: number; // Measured on NU8 testnet: v6 (0xd884b698) and v7 (0x8787a320)
  branchId: number; // NU8 = 0x42e13092
  hasIronwoodActions: boolean; // Compact block field 9 (ironwoodActions)
  actionIndex: number;
}

export interface MerkleProofStep {
  sibling: Bytes32;
  /** True when sibling is concatenated on the right of current hash (current || sibling). */
  isRight: boolean;
}

/**
 * Cryptographic inclusion proof binding a decrypted Zcash transaction to the canonical header
 * stored inside BSC `ZcashHeaderRelay` (`merkleRoot` + ZIP 244/248 `blockCommitments`, ZK-RT-01).
 */
export interface TransactionInclusionProof {
  txidHash: Bytes32;
  merkleBranch: readonly MerkleProofStep[];
  historyRoot: Bytes32;
  authDataRoot: Bytes32;
  terminator?: Bytes32;
}

export interface DecryptedNote {
  txid: string;
  blockHeight: number;
  blockHash: Bytes32;
  blockTime: number;
  txVersion: number;
  branchId: number;
  actionIndex: number;
  ironwoodOnly: boolean;
  valueZatoshi: bigint;
  memo: Uint8Array | string;
  receiver43: Uint8Array;
  /**
   * Raw Zcash transaction bytes corresponding to `txid`, cryptographically bound to
   * `{valueZatoshi, memo, receiver43, txVersion, branchId, actionIndex, ironwoodOnly}`
   * by `verifyTxBinding` (Gate-5 H3: defeats a malicious lightwalletd pairing a real block
   * txid + Merkle proof with forged payment fields).
   */
  rawTx: Uint8Array;
  /** Mandatory cryptographic inclusion proof verified against relay header commitments (ZK-RT-01). */
  inclusionProof: TransactionInclusionProof;
}

/**
 * Cryptographic verifier binding raw transaction bytes (`note.rawTx`) to `hit.txid` and the
 * decrypted note fields `{valueZatoshi, memo, receiver43, txVersion, branchId, actionIndex, ironwoodOnly}`.
 *
 * Defaults to the strict built-in BLAKE2b-256 + SHA-256 canonical raw-tx binding check in
 * `verifyDefaultTxBinding()`; production Rust integrations plug in `seam_payment::verify`
 * (full Orchard/Ironwood trial decryption + ZIP 244/248 txid digest verification).
 */
export type TxBindingVerifier = (
  rawTx: Uint8Array,
  hit: CompactBlockHit,
  note: DecryptedNote,
  order?: WatchedOrder,
) => boolean | Promise<boolean>;

export interface RelayHeaderState {
  inBestChain: boolean;
  confirmationWork: bigint;
  headerTime: bigint;
  /** Canonical 32-byte header merkleRoot from ZcashHeaderRelay.headerOf(blockHash). */
  merkleRoot: Bytes32;
  /** Canonical 32-byte header blockCommitments from ZcashHeaderRelay.headerOf(blockHash). */
  blockCommitments: Bytes32;
}

/**
 * Reads canonical header state + commitments from the BSC ZcashHeaderRelay
 * so a lying lightwalletd cannot trick the watcher into signing a fake release (SPEC §6 G04, TM A15, ZK-RT-01).
 */
export interface RelayInclusionReader {
  getHeaderState(blockHash: Bytes32): Promise<RelayHeaderState>;
}

/**
 * Reads live finalized on-chain order status from BSC `ZeckoutOrders.order(orderId)` (TM A11, ZK-RT-06).
 */
export interface OnChainOrderStatusReader {
  getFinalizedOrderStatus(orderId: Bytes32): Promise<OrderStatus>;
}

export interface LightwalletScanner {
  getLatestHeight(): Promise<number>;
  scanCompactHits(fromHeight: number, toHeight: number, order: WatchedOrder): Promise<CompactBlockHit[]>;
  fetchAndDecryptNote(hit: CompactBlockHit, uivk: string): Promise<DecryptedNote | null>;
}

export interface SignedReleasePayload {
  orderId: Bytes32;
  paymentRef: Bytes32;
  validUntil: bigint;
  signature: Hex;
  signer: Address;
  chainId: number;
  verifyingContract: Address;
  verifiedBlockHeight: number;
}

export type EvaluationOutcome =
  | { status: 'signed'; release: SignedReleasePayload }
  | { status: 'already_signed'; orderId: Bytes32 }
  | { status: 'manual_review'; orderId: Bytes32; reason: string }
  | { status: 'ignored'; orderId: Bytes32; reason: string }
  | { status: 'error'; orderId: Bytes32; reason: string };
