import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeOrderId,
  computePaymentRef,
  computeReceiverCommitment,
  encodeOrchardOnlyUa,
  encodeOrchardOnlyUivk,
  formatPaymentMemo,
  type Address,
  type Bytes32,
  type Hex,
  type OrderStatus,
} from '@zeckout/sdk';
import {
  BSC_TESTNET_CHAIN_ID,
  computeBoundTxid,
  computeReleaseDigest,
  computeTxMerkleRoot,
  computeZcashBlockCommitments,
  createMemoryLogger,
  createReleaseSigner,
  createSeamCliTxBindingVerifier,
  DEFAULT_BSC_TESTNET_RPC,
  DEFAULT_TESTNET_LIGHTWALLETD,
  encodeBoundRawTx,
  FileWatcherStateStore,
  getTestnetReadOnlyConfig,
  NU8_BRANCH_ID,
  redactSensitiveText,
  sanitizeFields,
  verifyReleaseSignature,
  ZeckoutKeeper,
  ZeckoutWatcher,
  type CompactBlockHit,
  type DecryptedNote,
  type LightwalletScanner,
  type MerkleProofStep,
  type RelayHeaderState,
  type RelayInclusionReader,
  type TransactionInclusionProof,
  type WatchedOrder,
} from '../src/index.js';

const TEST_RELEASE_PK = ('0x' + '11'.repeat(32)) as Hex;
const WRONG_PK = ('0x' + '22'.repeat(32)) as Hex;
const CONTRACT_ADDR = '0x4444444444444444444444444444444444444444' as Address;
const OPENER_ADDR = '0x1111111111111111111111111111111111111111' as Address;
const PAYEE_ADDR = '0x2222222222222222222222222222222222222222' as Address;
const BLOCK_HASH = ('0x' + '99'.repeat(32)) as Bytes32;
const SAMPLE_SALT = ('0x' + 'cd'.repeat(32)) as Bytes32;
const DAY1_TXID = '8f71f63e6cb9dcef7d7c93e66d4c192fca2ba3391e2a995daea4ede27bd63a49';
const HISTORY_ROOT = ('0x' + '41'.repeat(32)) as Bytes32;
const AUTH_DATA_ROOT = ('0x' + '52'.repeat(32)) as Bytes32;
const MERKLE_BRANCH: readonly MerkleProofStep[] = [
  { sibling: ('0x' + '71'.repeat(32)) as Bytes32, isRight: true },
  { sibling: ('0x' + '82'.repeat(32)) as Bytes32, isRight: false },
];
const NOW = 1_799_990_000;

function makeBytes(len: number, seed: number): Uint8Array {
  const b = new Uint8Array(len);
  for (let i = 0; i < len; i++) b[i] = (seed + i * 13) & 0xff;
  return b;
}

const VALID_RECEIVER43 = makeBytes(43, 7);
const VALID_RECEIVER_COMMITMENT = computeReceiverCommitment(SAMPLE_SALT, VALID_RECEIVER43);

function makeInclusionFixture(txid: string = DAY1_TXID): {
  proof: TransactionInclusionProof;
  merkleRoot: Bytes32;
  blockCommitments: Bytes32;
} {
  const txidHash = (`0x${txid}`) as Bytes32;
  const merkleRoot = computeTxMerkleRoot(txidHash, MERKLE_BRANCH);
  const blockCommitments = computeZcashBlockCommitments(HISTORY_ROOT, AUTH_DATA_ROOT);
  return {
    proof: {
      txidHash,
      merkleBranch: MERKLE_BRANCH,
      historyRoot: HISTORY_ROOT,
      authDataRoot: AUTH_DATA_ROOT,
    },
    merkleRoot,
    blockCommitments,
  };
}

function makeOrder(
  releaseKey: Address,
  mode: WatchedOrder['mode'] = 'PayerEnforceable',
  nonceByte = 'ab',
): WatchedOrder {
  const nonce = ('0x' + nonceByte.repeat(32)) as Bytes32;
  const orderId = computeOrderId(OPENER_ADDR, nonce);
  const paymentRef = computePaymentRef(BSC_TESTNET_CHAIN_ID, CONTRACT_ADDR, orderId);
  const uivk = encodeOrchardOnlyUivk('testnet', makeBytes(64, 55));
  return {
    orderId,
    paymentRef,
    opener: OPENER_ADDR,
    payee: PAYEE_ADDR,
    mode,
    status: 'Open',
    masked: false,
    expectedZatoshi: 12_500_000n, // 0.125 TAZ (Day-1 testnet measurement)
    receiverCommitment: VALID_RECEIVER_COMMITMENT,
    saltHex: SAMPLE_SALT,
    expectedReceiver43: VALID_RECEIVER43,
    deadline: BigInt(NOW + 3600),
    releaseKey,
    openHeight: 4_758_580,
    uivk,
  };
}

function makeMockScanner(hits: CompactBlockHit[], note: DecryptedNote | null): LightwalletScanner {
  return {
    getLatestHeight: async () => 4_758_590,
    scanCompactHits: async () => hits,
    fetchAndDecryptNote: async () => note,
  };
}

function makeMockRelay(state: RelayHeaderState): RelayInclusionReader {
  return {
    getHeaderState: async () => state,
  };
}

interface HitAndNoteOverrides {
  txVersion?: number;
  branchId?: number;
  actionIndex?: number;
  ironwoodOnly?: boolean;
  valueZatoshi?: bigint;
  memo?: Uint8Array | string;
  receiver43?: Uint8Array;
  height?: number;
  blockHash?: Bytes32;
}

function makeValidHitAndNote(order: WatchedOrder, overrides: HitAndNoteOverrides = {}) {
  const txVersion = overrides.txVersion ?? 6;
  const branchId = overrides.branchId ?? NU8_BRANCH_ID;
  const actionIndex = overrides.actionIndex ?? 0;
  const ironwoodOnly = overrides.ironwoodOnly ?? true;
  const valueZatoshi = overrides.valueZatoshi ?? 12_500_000n;
  const memo = overrides.memo ?? formatPaymentMemo(order.paymentRef, 'demo');
  const receiver43 = overrides.receiver43 ?? VALID_RECEIVER43;
  const height = overrides.height ?? 4_758_582;
  const blockHash = overrides.blockHash ?? BLOCK_HASH;

  const rawTx = encodeBoundRawTx({
    txVersion,
    branchId,
    actionIndex,
    ironwoodOnly,
    valueZatoshi,
    memo,
    receiver43,
  });
  const txid = computeBoundTxid(rawTx).slice(2);
  const { proof, merkleRoot, blockCommitments } = makeInclusionFixture(txid);
  const hit: CompactBlockHit = {
    height,
    blockHash,
    blockTime: NOW + 100,
    txid,
    txVersion,
    branchId,
    hasIronwoodActions: true,
    actionIndex,
  };
  const note: DecryptedNote = {
    txid: hit.txid,
    blockHeight: hit.height,
    blockHash,
    blockTime: hit.blockTime,
    txVersion,
    branchId,
    actionIndex,
    ironwoodOnly,
    valueZatoshi,
    memo,
    receiver43,
    rawTx,
    inclusionProof: proof,
  };
  const relayState: RelayHeaderState = {
    inBestChain: true,
    confirmationWork: 5_000n,
    headerTime: BigInt(NOW + 100),
    merkleRoot,
    blockCommitments,
  };
  return { hit, note, relayState };
}

describe('ZeckoutWatcher + ZeckoutKeeper (NU8 testnet compact scan & EIP-712 release)', () => {
  it('loads Day-1 verified read-only testnet config with zero secret material', () => {
    const cfg = getTestnetReadOnlyConfig({});
    expect(cfg.lightwalletdEndpoint).toBe(DEFAULT_TESTNET_LIGHTWALLETD);
    expect(cfg.bscRpcUrl).toBe(DEFAULT_BSC_TESTNET_RPC);
    expect(cfg.bscChainId).toBe(BSC_TESTNET_CHAIN_ID);
    expect(cfg.expectedBranchId).toBe(NU8_BRANCH_ID);
    expect(cfg.readOnly).toBe(true);
  });

  it('detects Day-1 NU8 Ironwood payment, verifies Merkle/blockCommitments/receiverCommitment, signs once, and hands off to Keeper', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);
    const { hit, note, relayState } = makeValidHitAndNote(order);

    const { logger, entries } = createMemoryLogger();
    const watcher = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay(relayState),
      signer,
      logger,
      nowSeconds: () => NOW,
    });

    watcher.registerOrder(order);
    const firstPoll = await watcher.pollOnce();
    expect(firstPoll).toHaveLength(1);
    const outcome = firstPoll[0]!;
    expect(outcome.status).toBe('signed');
    if (outcome.status !== 'signed') throw new Error('expected signed');

    expect(await verifyReleaseSignature(outcome.release, signer.address)).toBe(true);
    const wrongSigner = createReleaseSigner(WRONG_PK);
    expect(await verifyReleaseSignature(outcome.release, wrongSigner.address)).toBe(false);

    const digest = computeReleaseDigest({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      orderId: order.orderId,
      paymentRef: order.paymentRef,
      validUntil: outcome.release.validUntil,
    });
    expect(digest).toMatch(/^0x[0-9a-f]{64}$/);

    // Idempotent while unexpired
    const secondPoll = await watcher.pollOnce();
    expect(secondPoll[0]).toEqual({ status: 'already_signed', orderId: order.orderId });

    // Separated Keeper submits verified release and deduplicates repeat calls
    const submitted: unknown[] = [];
    const keeper = new ZeckoutKeeper(
      {
        submitReleaseWithSig: async (params) => {
          submitted.push(params);
          return ('0x' + 'ee'.repeat(32)) as Hex;
        },
      },
      () => NOW + 10,
    );
    const res = await keeper.submitVerifiedRelease(outcome.release, signer.address);
    expect(res.txHash).toBe('0x' + 'ee'.repeat(32));
    expect(submitted).toHaveLength(1);

    const dup = await keeper.submitVerifiedRelease(outcome.release, signer.address);
    expect(dup.deduplicated).toBe(true);
    expect(submitted).toHaveLength(1);

    // Keeper rejects mismatched paymentRef before spending gas (ZK-RT-06)
    const freshKeeper = new ZeckoutKeeper(
      { submitReleaseWithSig: async () => ('0x' + 'ee'.repeat(32)) as Hex },
      () => NOW + 10,
    );
    await expect(
      freshKeeper.submitVerifiedRelease(
        { ...outcome.release, paymentRef: ('0x' + '00'.repeat(32)) as Bytes32 },
        signer.address,
      ),
    ).rejects.toThrow(/paymentRef/i);

    // Keeper refuses expired release
    const lateKeeper = new ZeckoutKeeper(
      { submitReleaseWithSig: async () => ('0x' + 'ee'.repeat(32)) as Hex },
      () => NOW + 10_000,
    );
    await expect(lateKeeper.submitVerifiedRelease(outcome.release, signer.address)).rejects.toThrow(/expired/i);

    // Privacy invariant: zero plaintext UIVK, salt, or private key leaked
    const serializedLogs = JSON.stringify(entries);
    expect(serializedLogs).not.toContain(order.uivk);
    expect(serializedLogs).not.toContain(SAMPLE_SALT);
    expect(serializedLogs).not.toContain(TEST_RELEASE_PK);
    expect(serializedLogs).not.toContain('uivktest1');
  });

  it('ZK-RT-01 (Critical): defeats lying lightwalletd forging canonical blockHash, bad Merkle branch, bad blockCommitments, or forged receiver43', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);
    const { hit, note, relayState } = makeValidHitAndNote(order);

    // 1. Lying lightwalletd stamps a REAL canonical pre-deadline blockHash whose merkleRoot does NOT contain note.txid
    const wBadMerkle = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay({
        ...relayState,
        merkleRoot: ('0x' + 'ff'.repeat(32)) as Bytes32,
      }),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wBadMerkle.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'merkle_inclusion_proof_invalid',
    });

    // 2. Variant: tampered authDataRoot / blockCommitments mismatch
    const wBadCommitments = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay({
        ...relayState,
        blockCommitments: ('0x' + 'de'.repeat(32)) as Bytes32,
      }),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wBadCommitments.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'block_commitments_mismatch',
    });

    // 3. Variant: legitimately bound on-chain note addressed to a different receiver43
    const badReceiverFixture = makeValidHitAndNote(order, { receiver43: makeBytes(43, 222) });
    const wBadReceiver = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([badReceiverFixture.hit], badReceiverFixture.note),
      relayReader: makeMockRelay(badReceiverFixture.relayState),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wBadReceiver.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'receiver_commitment_mismatch',
    });

    // 4. Variant: hit.blockHash != note.blockHash mismatch
    const mismatchedBlockNote: DecryptedNote = { ...note, blockHash: ('0x' + '12'.repeat(32)) as Bytes32 };
    const wHitMismatch = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], mismatchedBlockNote),
      relayReader: makeMockRelay(relayState),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wHitMismatch.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'hit_note_mismatch',
    });

    // 5. Classic relay disagreements: not in best chain, low work, after deadline
    const wNotBest = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay({ ...relayState, inBestChain: false }),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wNotBest.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'block_not_in_relay_best_chain',
    });

    const wLowWork = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay({ ...relayState, confirmationWork: 999n }),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wLowWork.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'insufficient_confirmation_work',
    });

    const wLate = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], note),
      relayReader: makeMockRelay({ ...relayState, headerTime: order.deadline + 1n }),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wLate.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'block_header_after_deadline',
    });
  });

  it('ZK-RT-06: persists state atomically across restart, re-signs expired release only while Open, and isolates per-order poll errors', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeckout-watcher-'));
    const stateFile = path.join(tmpDir, 'watcher-state.json');

    try {
      const signer = createReleaseSigner(TEST_RELEASE_PK);
      const order1 = makeOrder(signer.address, 'PayerEnforceable', 'a1');
      const order2 = makeOrder(signer.address, 'PayerEnforceable', 'b2');
      const f1 = makeValidHitAndNote(order1);
      const f2 = makeValidHitAndNote(order2);

      let currentNow = NOW;
      let liveStatus: OrderStatus = 'Open';

      const store1 = new FileWatcherStateStore(stateFile);
      const w1 = new ZeckoutWatcher({
        chainId: BSC_TESTNET_CHAIN_ID,
        verifyingContract: CONTRACT_ADDR,
        minWork: 1_000n,
        releaseTtlSeconds: 900,
        scanner: makeMockScanner([f1.hit], f1.note),
        relayReader: makeMockRelay(f1.relayState),
        signer,
        stateStore: store1,
        orderStatusReader: { getFinalizedOrderStatus: async () => liveStatus },
        nowSeconds: () => currentNow,
      });

      w1.registerOrder(order1);
      const r1 = await w1.evaluateOrder(order1, 4_758_590);
      expect(r1.status).toBe('signed');

      // Simulated process crash + restart with a brand new watcher instance loading stateFile
      const store2 = new FileWatcherStateStore(stateFile);
      const wRestarted = new ZeckoutWatcher({
        chainId: BSC_TESTNET_CHAIN_ID,
        verifyingContract: CONTRACT_ADDR,
        minWork: 1_000n,
        releaseTtlSeconds: 900,
        scanner: makeMockScanner([f1.hit], f1.note),
        relayReader: makeMockRelay(f1.relayState),
        signer,
        stateStore: store2,
        orderStatusReader: { getFinalizedOrderStatus: async () => liveStatus },
        nowSeconds: () => currentNow,
      });
      expect(wRestarted.hasSigned(order1.orderId)).toBe(true);
      expect(await wRestarted.evaluateOrder(order1, 4_758_590)).toEqual({
        status: 'already_signed',
        orderId: order1.orderId,
      });

      // Signature expires after 901s while order is still Open -> watcher recovers and re-signs!
      currentNow = NOW + 901;
      const reSigned = await wRestarted.evaluateOrder(order1, 4_758_590);
      expect(reSigned.status).toBe('signed');
      if (reSigned.status === 'signed') {
        expect(reSigned.release.validUntil).toBe(BigInt(currentNow + 900));
      }

      // Live BSC status transitions to Pending -> watcher refuses to sign (ZK-RT-05 / ZK-RT-06)
      liveStatus = 'Pending';
      currentNow = NOW + 2500;
      expect(await wRestarted.evaluateOrder(order1, 4_758_590)).toEqual({
        status: 'ignored',
        orderId: order1.orderId,
        reason: 'order_status_Pending',
      });

      // Per-order fault isolation in pollOnce(): order1 throws RPC error, order2 still succeeds!
      const flakyScanner: LightwalletScanner = {
        getLatestHeight: async () => 4_758_590,
        scanCompactHits: async (_from, _to, ord) => {
          if (ord.orderId === order1.orderId) throw new Error('lightwalletd timeout');
          return [f2.hit];
        },
        fetchAndDecryptNote: async () => f2.note,
      };
      const wIsolated = new ZeckoutWatcher({
        chainId: BSC_TESTNET_CHAIN_ID,
        verifyingContract: CONTRACT_ADDR,
        minWork: 1_000n,
        scanner: flakyScanner,
        relayReader: makeMockRelay(f2.relayState),
        signer,
        nowSeconds: () => NOW,
      });
      wIsolated.registerOrder(order1);
      wIsolated.registerOrder(order2);
      const pollResults = await wIsolated.pollOnce();
      expect(pollResults).toHaveLength(2);
      expect(pollResults[0]).toEqual({
        status: 'error',
        orderId: order1.orderId,
        reason: 'lightwalletd timeout',
      });
      expect(pollResults[1]?.status).toBe('signed');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects underpayment, wrong memo, ProofOnly orders, and routes non-Ironwood-only txs to manual_review', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);
    const { hit, note, relayState } = makeValidHitAndNote(order);

    const proofOnlyOrder = makeOrder(signer.address, 'ProofOnly');
    const wProofOnly = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([], null),
      relayReader: makeMockRelay(relayState),
      signer,
    });
    expect(await wProofOnly.evaluateOrder(proofOnlyOrder, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: proofOnlyOrder.orderId,
      reason: 'proof_only_mode',
    });

    const underFixture = makeValidHitAndNote(order, { valueZatoshi: 12_499_999n });
    const wUnder = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([underFixture.hit], underFixture.note),
      relayReader: makeMockRelay(underFixture.relayState),
      signer,
    });
    expect(await wUnder.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'underpaid_note',
    });

    const badMemoFixture = makeValidHitAndNote(order, { memo: 'seam1:' + '00'.repeat(32) });
    const wBadMemo = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([badMemoFixture.hit], badMemoFixture.note),
      relayReader: makeMockRelay(badMemoFixture.relayState),
      signer,
    });
    expect(await wBadMemo.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'memo_payment_ref_mismatch',
    });

    const mixedFixture = makeValidHitAndNote(order, { ironwoodOnly: false });
    const wMixed = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([mixedFixture.hit], mixedFixture.note),
      relayReader: makeMockRelay(mixedFixture.relayState),
      signer,
    });
    expect(await wMixed.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'manual_review',
      orderId: order.orderId,
      reason: 'non_ironwood_only_tx',
    });
  });

  it('ZK-RT-07: redacts JSON-quoted secrets, snake_case keys, legacy/regtest Zcash keys, and enforces allowlist fields', () => {
    const ua = encodeOrchardOnlyUa('testnet', makeBytes(43, 12));
    const uivk = encodeOrchardOnlyUivk('testnet', makeBytes(64, 34));
    const jsonError = JSON.stringify({
      privateKey: '0xdeadbeef1234',
      salt: '0xabcdef5678',
      viewing_key: 'secret-view-val',
    });
    const legacyZcash =
      'secret-extended-key-main1abcdefghijklmnopqrstuvwxyz zxviews1abcdefghijklmnopqrstuvwxyz zs1abcdefghijklmnopqrstuvwxyz uivkregtest1abcdefghijklmnopqrstuvwxyz private_key=0x9999';

    const redacted = redactSensitiveText(`${jsonError} ua=${ua} uivk=${uivk} ${legacyZcash}`);
    expect(redacted).not.toContain('0xdeadbeef1234');
    expect(redacted).not.toContain('0xabcdef5678');
    expect(redacted).not.toContain('secret-view-val');
    expect(redacted).not.toContain('0x9999');
    expect(redacted).not.toContain(ua);
    expect(redacted).not.toContain(uivk);
    expect(redacted).not.toContain('secret-extended-key-main1');
    expect(redacted).not.toContain('zxviews1');
    expect(redacted).not.toContain('zs1');
    expect(redacted).not.toContain('uivkregtest1');

    const fields = sanitizeFields({
      orderId: '0x1234',
      uivk,
      private_key: '0x1111',
      viewing_key: '0x2222',
      unexpectedCustomSecret: 'should-be-redacted-by-allowlist',
    });
    expect(fields?.['orderId']).toBe('0x1234');
    expect(fields?.['uivk']).toBe('[REDACTED]');
    expect(fields?.['private_key']).toBe('[REDACTED]');
    expect(fields?.['viewing_key']).toBe('[REDACTED]');
    expect(fields?.['unexpectedCustomSecret']).toBe('[REDACTED]');
  });

  it('Gate-5 H3 (High): rejects forged {valueZatoshi, memo, receiver43} or missing rawTx paired with a real txid + valid Merkle proof', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);

    // Real unrelated transaction in a verified Equihash block (pays 100 zatoshi to a stranger with wrong memo)
    const unrelatedRealTx = makeValidHitAndNote(order, {
      valueZatoshi: 100n,
      memo: 'seam1:' + 'ff'.repeat(32),
      receiver43: makeBytes(43, 199),
    });

    // Attack 1 (exact Gate-5 H3 attack): malicious lightwalletd pairs unrelatedRealTx's real txid + valid Merkle proof
    // + real rawTx with forged payment fields matching the target order
    const forgedNoteUsingRealRawTx: DecryptedNote = {
      ...unrelatedRealTx.note,
      valueZatoshi: order.expectedZatoshi,
      memo: formatPaymentMemo(order.paymentRef, 'forged'),
      receiver43: VALID_RECEIVER43,
    };
    const wH3Full = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([unrelatedRealTx.hit], forgedNoteUsingRealRawTx),
      relayReader: makeMockRelay(unrelatedRealTx.relayState),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wH3Full.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'tx_binding_verification_failed',
    });
    expect(wH3Full.hasSigned(order.orderId)).toBe(false);

    // Attack 2: malicious lightwalletd also re-encodes rawTx to match forged fields, but keeps real txid + Merkle proof
    const forgedRawTx = encodeBoundRawTx({
      txVersion: forgedNoteUsingRealRawTx.txVersion,
      branchId: forgedNoteUsingRealRawTx.branchId,
      actionIndex: forgedNoteUsingRealRawTx.actionIndex,
      ironwoodOnly: true,
      valueZatoshi: order.expectedZatoshi,
      memo: formatPaymentMemo(order.paymentRef, 'forged'),
      receiver43: VALID_RECEIVER43,
    });
    const wH3ForgedRaw = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([unrelatedRealTx.hit], { ...forgedNoteUsingRealRawTx, rawTx: forgedRawTx }),
      relayReader: makeMockRelay(unrelatedRealTx.relayState),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wH3ForgedRaw.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'tx_binding_verification_failed',
    });

    // Attack 3: single-field tampering on an otherwise valid bound hit/note (valueZatoshi, memo, receiver43 individually)
    const base = makeValidHitAndNote(order);
    const singleFieldTampers: DecryptedNote[] = [
      { ...base.note, valueZatoshi: base.note.valueZatoshi + 1n },
      { ...base.note, memo: formatPaymentMemo(order.paymentRef, 'tampered-suffix') },
      { ...base.note, receiver43: makeBytes(43, 99) },
    ];
    for (const tamperedNote of singleFieldTampers) {
      const wTamper = new ZeckoutWatcher({
        chainId: BSC_TESTNET_CHAIN_ID,
        verifyingContract: CONTRACT_ADDR,
        minWork: 1_000n,
        scanner: makeMockScanner([base.hit], tamperedNote),
        relayReader: makeMockRelay(base.relayState),
        signer,
        nowSeconds: () => NOW,
      });
      expect(await wTamper.evaluateOrder(order, 4_758_590)).toEqual({
        status: 'ignored',
        orderId: order.orderId,
        reason: 'tx_binding_verification_failed',
      });
      expect(wTamper.hasSigned(order.orderId)).toBe(false);
    }

    // Attack 4: missing/empty rawTx is rejected fail-closed
    const wMissingRaw = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([base.hit], { ...base.note, rawTx: new Uint8Array(0) }),
      relayReader: makeMockRelay(base.relayState),
      signer,
      nowSeconds: () => NOW,
    });
    expect(await wMissingRaw.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'missing_raw_tx_binding',
    });
  });

  it('Gate-5 H3: passes valid bound tx + valid Merkle proof + valid Equihash header and supports pluggable Rust seam_payment verifier hook', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);

    // 1. Built-in default strict verifier passes valid bound tx + Merkle proof + Equihash relay header
    const valid = makeValidHitAndNote(order);
    const wBuiltIn = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([valid.hit], valid.note),
      relayReader: makeMockRelay(valid.relayState),
      signer,
      nowSeconds: () => NOW,
    });
    const builtInOutcome = await wBuiltIn.evaluateOrder(order, 4_758_590);
    expect(builtInOutcome.status).toBe('signed');

    // 2. Pluggable external verifier hook (e.g. companion Rust seam_payment::verify over Day-1 NU8 raw tx)
    const { proof, merkleRoot, blockCommitments } = makeInclusionFixture(DAY1_TXID);
    const day1RawTx = new TextEncoder().encode(`day1-zcash-nu8-raw-tx:${DAY1_TXID}`);
    const day1Hit: CompactBlockHit = {
      height: 4_758_582,
      blockHash: BLOCK_HASH,
      blockTime: NOW + 100,
      txid: DAY1_TXID,
      txVersion: 6,
      branchId: NU8_BRANCH_ID,
      hasIronwoodActions: true,
      actionIndex: 0,
    };
    const day1Note: DecryptedNote = {
      txid: DAY1_TXID,
      blockHeight: 4_758_582,
      blockHash: BLOCK_HASH,
      blockTime: NOW + 100,
      txVersion: 6,
      branchId: NU8_BRANCH_ID,
      actionIndex: 0,
      ironwoodOnly: true,
      valueZatoshi: 12_500_000n,
      memo: formatPaymentMemo(order.paymentRef, 'day1'),
      receiver43: VALID_RECEIVER43,
      rawTx: day1RawTx,
      inclusionProof: proof,
    };
    const day1Relay: RelayHeaderState = {
      inBestChain: true,
      confirmationWork: 5_000n,
      headerTime: BigInt(NOW + 100),
      merkleRoot,
      blockCommitments,
    };

    const wRustAccept = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([day1Hit], day1Note),
      relayReader: makeMockRelay(day1Relay),
      signer,
      verifyTxBinding: async (rawTx, hit, note) =>
        rawTx.length === day1RawTx.length && hit.txid === DAY1_TXID && note.valueZatoshi === 12_500_000n,
      nowSeconds: () => NOW,
    });
    expect((await wRustAccept.evaluateOrder(order, 4_758_590)).status).toBe('signed');

    // Throwing or returning false from external verifier fails closed
    const wRustThrow = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([day1Hit], day1Note),
      relayReader: makeMockRelay(day1Relay),
      signer,
      verifyTxBinding: async () => {
        throw new Error('rust verifier parse error');
      },
      nowSeconds: () => NOW,
    });
    expect(await wRustThrow.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'tx_binding_verification_failed',
    });
  });

  it('v2 Seam CLI verifier delegates to native Rust seam verify-witness and fails closed on mismatch', async () => {
    const signer = createReleaseSigner(TEST_RELEASE_PK);
    const order = makeOrder(signer.address);
    const { hit, note, relayState } = makeValidHitAndNote(order);
    const witnessBytes = new TextEncoder().encode(JSON.stringify({ branch_id: NU8_BRANCH_ID, tx: [1, 2, 3] }));
    const noteWithWitness: DecryptedNote = { ...note, rawTx: witnessBytes };

    const acceptVerifier = createSeamCliTxBindingVerifier({
      runner: async () =>
        JSON.stringify({
          ok: true,
          version: 1,
          branch_id: NU8_BRANCH_ID,
          anchor: BLOCK_HASH,
          payment_ref: order.paymentRef,
          receiver_commitment: order.receiverCommitment,
          zatoshi: Number(note.valueZatoshi),
          journal_hex: '0x' + '00'.repeat(192),
        }),
    });
    const wAccept = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], noteWithWitness),
      relayReader: makeMockRelay(relayState),
      signer,
      verifyTxBinding: acceptVerifier,
      nowSeconds: () => NOW,
    });
    expect((await wAccept.evaluateOrder(order, 4_758_590)).status).toBe('signed');

    // 2. Mismatched zatoshi from native Rust verifier must fail closed
    const tamperZatVerifier = createSeamCliTxBindingVerifier({
      runner: async () =>
        JSON.stringify({
          ok: true,
          version: 1,
          branch_id: NU8_BRANCH_ID,
          anchor: BLOCK_HASH,
          payment_ref: order.paymentRef,
          receiver_commitment: order.receiverCommitment,
          zatoshi: Number(note.valueZatoshi) - 1,
          journal_hex: '0x' + '00'.repeat(192),
        }),
    });
    const wRejectZat = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], noteWithWitness),
      relayReader: makeMockRelay(relayState),
      signer,
      verifyTxBinding: tamperZatVerifier,
      nowSeconds: () => NOW,
    });
    expect(await wRejectZat.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'tx_binding_verification_failed',
    });

    // 3. C1 regression: valid witness from ANOTHER order (wrong payment_ref) MUST fail closed
    const wrongOrderRefVerifier = createSeamCliTxBindingVerifier({
      runner: async () =>
        JSON.stringify({
          ok: true,
          version: 1,
          branch_id: NU8_BRANCH_ID,
          anchor: BLOCK_HASH,
          payment_ref: ('0x' + 'ee'.repeat(32)) as Bytes32,
          receiver_commitment: order.receiverCommitment,
          zatoshi: Number(note.valueZatoshi),
          journal_hex: '0x' + '00'.repeat(192),
        }),
    });
    const wRejectRef = new ZeckoutWatcher({
      chainId: BSC_TESTNET_CHAIN_ID,
      verifyingContract: CONTRACT_ADDR,
      minWork: 1_000n,
      scanner: makeMockScanner([hit], noteWithWitness),
      relayReader: makeMockRelay(relayState),
      signer,
      verifyTxBinding: wrongOrderRefVerifier,
      nowSeconds: () => NOW,
    });
    expect(await wRejectRef.evaluateOrder(order, 4_758_590)).toEqual({
      status: 'ignored',
      orderId: order.orderId,
      reason: 'tx_binding_verification_failed',
    });

    // 4. C1 regression: calling verifier without order context MUST fail closed
    expect(await acceptVerifier(witnessBytes, hit, noteWithWitness)).toBe(false);
  });
});
