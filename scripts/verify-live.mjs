#!/usr/bin/env node
/**
 * Zero-wallet, zero-private-key public live audit for Zeckout (BSC Testnet Chain 97 + Zcash NU8).
 *
 * Verifies against live public endpoints:
 *   1. 6/6 Chain-97 contracts verified on Sourcify + non-empty on-chain bytecode
 *   2. Ownerless RISC Zero 3.1.0 Groth16 verifier & dual verifier (plain + masked NU8) wiring
 *   3. 18 consecutive NU8 Equihash-verified headers (#4,762,290..#4,762,308) with prevHash linkage
 *   4. Live Order #1 Settled(PaymentProven), live Groth16 verify(), and 1-bit tamper revert (0x439cc0cd)
 *   5. Live Order #2 Pending and live seller refund() revert SettlementIsPending (0x8d4c50e5)
 *   6. Live Order #3 cross-order proof replay revert ReferenceMismatch (0x0a85dcc5)
 *   7. Shielded Labs Zero-Indexer v0.2.0 dual-source consensus (zero.zec.rocks + shield.fastz.cash)
 *
 * Usage:
 *   npm run verify:live
 *   node scripts/verify-live.mjs [--skip-zero-indexer]
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  parseAbi,
} from 'viem';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NU8_CHECKPOINT_CFG = JSON.parse(
  readFileSync(join(__dirname, '..', 'contracts', 'config', 'testnet-checkpoint-nu8-v2.json'), 'utf8'),
);

const BSC_TESTNET_RPCS = [
  process.env.ZECKOUT_BSC_RPC_URL,
  'https://bsc-testnet-rpc.publicnode.com',
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  'https://data-seed-prebsc-2-s1.bnbchain.org:8545',
].filter(Boolean);

const CONTRACT_SPECS = [
  { name: 'ZeckoutOrders', address: '0x3b25cDec0D652923921B34a9D5Cc261955f2B56b', requireExact: true },
  { name: 'ZcashMaskedPaymentVerifier', address: '0x62c83ED3b162774b414d56e30C81e8640FD93168', requireExact: true },
  { name: 'ZcashPaymentVerifier', address: '0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3', requireExact: true },
  { name: 'ZcashHeaderRelay', address: '0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0', requireExact: false },
  { name: 'ZcashEquihash', address: '0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4', requireExact: false },
  { name: 'RiscZeroGroth16Verifier', address: '0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6', requireExact: true },
];

const CONTRACTS = Object.fromEntries(CONTRACT_SPECS.map((c) => [c.name, c.address]));

const EXPECTED = {
  nu8BranchId: 0x42e13092,
  risc0Selector: '0xe71e6620',
  plainImageId: '0xf3ccc7f740d8c8b609b05414444e50092004fe29ba25296b85d8c19c90dd6c7d',
  maskedImageId: '0x738bfeaebe350b2ab29d96fe0b3d7f2176b573f65bfd338bc3fe46f42a98de1e',
  checkpointHeight: BigInt(NU8_CHECKPOINT_CFG.checkpoint_height),
  checkpointHash: NU8_CHECKPOINT_CFG.checkpoint_hash,
  nextHeaderHash: NU8_CHECKPOINT_CFG.next_header_hash,
  minRelayTipHeight: 4_762_308n,
  pinnedTipHash4762308: '0x9e1cfb9313911b81c5ee6fcb033b5c9397c58f290cbf020dee8803b5211b0000',
  minRelayChainWork: 2_467_727n,
  order1Id: '0x9c88a1c3e24cd24ef80240947cd8f3c7acf6a356ddab0329982740b9f35bf213',
  order1MaskedAmount: 12259966637501236319n,
  order1Anchor: '0x503580713727aea6b2868d62fcc0f638e74225cbbd86600f144cc88ed21f0000',
  order2Anchor: '0x1f769cb1e2dced985f25206ff5fe871474e45134f54f70b48ad6466b671b0000',
  order2Id: '0x78a71ca0d779b6e0409915c3b5ffe75e8b0041d502c0576858b2b3177dffdd84',
  order3Id: '0x57e89e3151c1ca9b695c0501a8d4f868f41222f3c2ee0b58e9c3b09d7cfcdafd',
  journal1:
    '0x0000000000000000000000000000000000000000000000000000000000000002' +
    '0000000000000000000000000000000000000000000000000000000042e13092' +
    '503580713727aea6b2868d62fcc0f638e74225cbbd86600f144cc88ed21f0000' +
    'e55ae8ab18eb68da024b7e9535855e97365e15e5022a82fa9941b61b7a9d6690' +
    '8f97ff56096072a9eda55f4cdfee6b3f03c0c0e53b9b4f370aab967f49c8a5c1' +
    '000000000000000000000000000000000000000000000000aa2426b36266c45f',
  seal1:
    '0xe71e662020fb1ab0773f33ba55a721c2f1a55373248343aa53fc7ae746157bde' +
    'b4acfaeb270b759a3c23c8be465762e0155a9c94127931b4ab9e7e971f852274' +
    '313093e714bcac53fd19e94c134f14a78a98a3dcb833f1ec72d8034c419b936d' +
    'daa5d9391fff9778c3917ae6cc92c4629a9448d651e232fc3a646b2c52afb06c' +
    'fb65d1a8234b5804682447cb98f63812a1f3519890aa4eb4d0b20359b5784647' +
    'aa23639d28173cfeb8ca55d89120c07a0092e83e07eecdcf6adceb0cfa1455e6' +
    'a3e8bb0522c7362876e66d4ab257a76b6f91eebd07659e1e70f4edf93272f738' +
    'd0caeeb11881b4bd31011c3eeeb3d39da5137204330c5077c557f44640148585' +
    '4c2f5f55',
};

const ORDERS_ABI = parseAbi([
  'function verifier() view returns (address)',
  'function maskedVerifier() view returns (address)',
  'function relay() view returns (address)',
  'function order(bytes32 orderId) view returns ((address opener, uint8 assetKind, address asset, uint256 amountOrTokenId, address payee, bytes32 receiverCommitment, bool masked, uint64 zatoshiOrMask, uint64 deadline, uint64 droppedAt, address releaseKey, uint8 mode, address notify, uint8 status, uint8 settlementKind))',
  'function prove(bytes32 orderId, bytes journal, bytes seal)',
  'function refund(bytes32 orderId)',
]);

const VERIFIER_ABI = parseAbi([
  'function relay() view returns (address)',
  'function riscZeroVerifier() view returns (address)',
  'function selector() view returns (bytes4)',
  'function imageId() view returns (bytes32)',
  'function branchAllowed(uint256 branchId) view returns (bool)',
  'function verify(bytes journal, bytes seal) view returns ((uint32 branchId, bytes32 anchor, bytes32 paymentRef, bytes32 receiverCommitment, uint64 maskedAmount) payment, uint256 anchorWork)',
]);

const RELAY_ABI = parseAbi([
  'function checkpointHash() view returns (bytes32)',
  'function checkpointHeight() view returns (uint256)',
  'function bestChainTip() view returns (bytes32 hash, uint256 height, uint256 chainWork)',
  'function bestBlockHashAt(uint256 height) view returns (bytes32)',
  'function isInBestChain(bytes32 hash) view returns (bool)',
  'function confirmationWork(bytes32 hash) view returns (uint256)',
  'function headerOf(bytes32 hash) view returns ((bool known, bytes32 prevHash, uint256 height, uint256 time, uint256 bits, uint256 chainWork, bytes32 merkleRoot, bytes32 blockCommitments))',
]);

let failures = 0;
let passed = 0;
let skipped = 0;

function pass(label, detail) {
  passed++;
  console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
}

function skip(label, detail) {
  skipped++;
  console.log(`  [SKIP] ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail) {
  failures++;
  console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
}

function assertEq(actual, expected, label) {
  if (String(actual).toLowerCase() !== String(expected).toLowerCase()) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
  }
}

function flipHexByte(hex, byteOffset) {
  const body = hex.slice(2);
  const idx = byteOffset * 2;
  const orig = Number.parseInt(body.slice(idx, idx + 2), 16);
  const flipped = (orig ^ 0x01).toString(16).padStart(2, '0');
  return `0x${body.slice(0, idx)}${flipped}${body.slice(idx + 2)}`;
}

async function rpcRequest(method, params) {
  let lastErr = 'All BSC Testnet RPCs failed';
  for (const url of BSC_TESTNET_RPCS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        lastErr = `${url} HTTP ${resp.status}`;
        continue;
      }
      const json = await resp.json();
      if (json.result !== undefined) {
        return { ok: true, result: json.result, url };
      }
      if (json.error) {
        const rawErrData =
          typeof json.error.data === 'string'
            ? json.error.data
            : typeof json.error.data === 'object' && json.error.data?.data
              ? json.error.data.data
              : undefined;
        const msg = json.error.message ?? '';
        const isRevert =
          (rawErrData && rawErrData.startsWith('0x') && rawErrData.length >= 10) ||
          json.error.code === 3 ||
          /revert/i.test(msg);
        if (!isRevert) {
          lastErr = `${url} RPC error ${json.error.code ?? ''}: ${msg}`;
          continue;
        }
        return {
          ok: false,
          revertData: rawErrData,
          revertSelector: rawErrData && rawErrData.length >= 10 ? rawErrData.slice(0, 10).toLowerCase() : undefined,
          message: msg,
          url,
        };
      }
    } catch (e) {
      lastErr = `${url}: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastErr);
}

async function callView(to, abi, functionName, args = []) {
  const data = encodeFunctionData({ abi, functionName, args });
  const res = await rpcRequest('eth_call', [{ to, data }, 'latest']);
  if (!res.ok) {
    throw new Error(`${functionName}() reverted: ${res.revertSelector ?? res.message}`);
  }
  return decodeFunctionResult({ abi, functionName, data: res.result });
}

async function checkSourcifyAndBytecode() {
  console.log('\n[1/7] 6/6 Chain-97 Sourcify Source Verification & Live Bytecode');
  const entries = Object.entries(CONTRACTS);
  const addresses = entries.map(([, addr]) => addr).join(',');

  let sourcifyMap = new Map();
  try {
    const resp = await fetch(
      `https://sourcify.dev/server/check-all-by-addresses?addresses=${addresses}&chainIds=97`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (resp.ok) {
      const data = await resp.json();
      for (const item of data) {
        const chain97 = (item.chainIds ?? []).find((c) => String(c.chainId) === '97');
        if (chain97) {
          sourcifyMap.set(item.address.toLowerCase(), chain97.status);
        }
      }
    }
  } catch {
    // fallback to per-address v2 API below
  }

  for (const { name, address: addr, requireExact } of CONTRACT_SPECS) {
    try {
      const codeRes = await rpcRequest('eth_getCode', [addr, 'latest']);
      if (!codeRes.ok || !codeRes.result || codeRes.result === '0x' || codeRes.result.length < 10) {
        throw new Error('empty bytecode on Chain 97');
      }
      const codeBytes = (codeRes.result.length - 2) / 2;

      let status = sourcifyMap.get(addr.toLowerCase());
      if (!status) {
        const v2 = await fetch(`https://sourcify.dev/server/v2/contract/97/${addr}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (v2.ok) {
          const j = await v2.json();
          status = j.match ?? j.runtimeMatch;
        }
      }
      const isExact = status === 'perfect' || status === 'exact_match';
      const isAnyMatch = isExact || status === 'partial' || status === 'match';
      if (requireExact ? !isExact : !isAnyMatch) {
        throw new Error(
          `Sourcify status mismatch (expected ${requireExact ? 'exact_match/perfect' : 'match'}, got ${status ?? 'none'})`,
        );
      }
      pass(`${name} (${addr})`, `Sourcify=${status}, bytecode=${codeBytes} bytes`);
    } catch (e) {
      fail(`${name} (${addr})`, e instanceof Error ? e.message : String(e));
    }
  }
}

async function checkWiring() {
  console.log('\n[2/7] Dual Verifier & Ownerless RISC Zero 3.1.0 Wiring');
  try {
    const [plainAddr, maskedAddr, relayAddr] = await Promise.all([
      callView(CONTRACTS.ZeckoutOrders, ORDERS_ABI, 'verifier'),
      callView(CONTRACTS.ZeckoutOrders, ORDERS_ABI, 'maskedVerifier'),
      callView(CONTRACTS.ZeckoutOrders, ORDERS_ABI, 'relay'),
    ]);
    assertEq(plainAddr, CONTRACTS.ZcashPaymentVerifier, 'ZeckoutOrders.verifier()');
    assertEq(maskedAddr, CONTRACTS.ZcashMaskedPaymentVerifier, 'ZeckoutOrders.maskedVerifier()');
    assertEq(relayAddr, CONTRACTS.ZcashHeaderRelay, 'ZeckoutOrders.relay()');
    pass('ZeckoutOrders wiring', 'plainVerifier + maskedVerifier + ZcashHeaderRelay pinned');

    for (const [label, addr, expectedImageId] of [
      ['ZcashPaymentVerifier (v1 plain NU8)', CONTRACTS.ZcashPaymentVerifier, EXPECTED.plainImageId],
      ['ZcashMaskedPaymentVerifier (v2 masked NU8)', CONTRACTS.ZcashMaskedPaymentVerifier, EXPECTED.maskedImageId],
    ]) {
      const [r0, sel, img, nu8Ok, vRelay] = await Promise.all([
        callView(addr, VERIFIER_ABI, 'riscZeroVerifier'),
        callView(addr, VERIFIER_ABI, 'selector'),
        callView(addr, VERIFIER_ABI, 'imageId'),
        callView(addr, VERIFIER_ABI, 'branchAllowed', [EXPECTED.nu8BranchId]),
        callView(addr, VERIFIER_ABI, 'relay'),
      ]);
      assertEq(r0, CONTRACTS.RiscZeroGroth16Verifier, `${label}.riscZeroVerifier()`);
      assertEq(sel, EXPECTED.risc0Selector, `${label}.selector()`);
      assertEq(img, expectedImageId, `${label}.imageId()`);
      assertEq(vRelay, CONTRACTS.ZcashHeaderRelay, `${label}.relay()`);
      if (!nu8Ok) throw new Error(`${label} does not allow NU8 branch 0x42e13092`);
      pass(label, `r0=${r0.slice(0, 10)}…, selector=${sel}, imageId=${img.slice(0, 14)}…, NU8=allowed`);
    }
  } catch (e) {
    fail('Dual verifier wiring', e instanceof Error ? e.message : String(e));
  }
}

async function checkRelayHeaders() {
  console.log('\n[3/7] 18 Consecutive NU8 Equihash-Verified Headers (#4,762,290..#4,762,308 vs Pinned Checkpoint)');
  try {
    const [cpHash, cpHeight, tip] = await Promise.all([
      callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'checkpointHash'),
      callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'checkpointHeight'),
      callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'bestChainTip'),
    ]);
    const [tipHash, tipHeight, tipWork] = tip;
    assertEq(cpHash, EXPECTED.checkpointHash, 'checkpointHash (vs contracts/config/testnet-checkpoint-nu8-v2.json)');
    assertEq(cpHeight, EXPECTED.checkpointHeight, 'checkpointHeight');
    if (tipHeight < EXPECTED.minRelayTipHeight) {
      throw new Error(`bestChainTip height ${tipHeight} < ${EXPECTED.minRelayTipHeight}`);
    }
    if (tipWork < EXPECTED.minRelayChainWork) {
      throw new Error(`bestChainTip chainWork ${tipWork} < ${EXPECTED.minRelayChainWork}`);
    }
    pass(
      'ZcashHeaderRelay checkpoint & bestChainTip()',
      `checkpoint=#${cpHeight.toString()} (${cpHash.slice(0, 14)}…), tip=#${tipHeight.toString()}, chainWork=${tipWork.toString()}`,
    );

    // Verify all 18 relayed blocks (#4,762,291..#4,762,308) link consecutively AND match pinned NU8 block hashes
    const heights = [];
    for (let h = EXPECTED.checkpointHeight; h <= EXPECTED.minRelayTipHeight; h++) {
      heights.push(h);
    }
    const hashes = await Promise.all(
      heights.map((h) => callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'bestBlockHashAt', [h])),
    );
    const headers = await Promise.all(
      hashes.map((hash) => callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'headerOf', [hash])),
    );

    assertEq(hashes[0], EXPECTED.checkpointHash, 'bestBlockHashAt(4762290)');
    assertEq(hashes[1], EXPECTED.nextHeaderHash, 'bestBlockHashAt(4762291) vs testnet-checkpoint-nu8-v2.json');
    assertEq(hashes[13], EXPECTED.order1Anchor, 'bestBlockHashAt(4762303) Order #1 anchor');
    assertEq(hashes[16], EXPECTED.order2Anchor, 'bestBlockHashAt(4762306) Order #2 anchor');
    assertEq(hashes[18], EXPECTED.pinnedTipHash4762308, 'bestBlockHashAt(4762308) pinned NU8 tip');

    for (let i = 0; i < heights.length; i++) {
      const h = heights[i];
      const info = headers[i];
      if (!info.known) throw new Error(`Header #${h} not known`);
      if (info.height !== h) throw new Error(`Header #${h} mismatched stored height ${info.height}`);
      if (i > 0) {
        if (info.prevHash.toLowerCase() !== hashes[i - 1].toLowerCase()) {
          throw new Error(`Header #${h} prevHash broken (${info.prevHash} != ${hashes[i - 1]})`);
        }
      }
    }
    pass(
      '18/18 NU8 Equihash header chain & pinned block hashes',
      `#4,762,290..#4,762,308 prevHash chain + checkpoint/anchor/tip hashes verified`,
    );

    const [inBest, confWork] = await Promise.all([
      callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'isInBestChain', [EXPECTED.order1Anchor]),
      callView(CONTRACTS.ZcashHeaderRelay, RELAY_ABI, 'confirmationWork', [EXPECTED.order1Anchor]),
    ]);
    if (!inBest || confWork < 200_000n) {
      throw new Error(`Order #1 anchor #4,762,303 not final (inBest=${inBest}, work=${confWork})`);
    }
    pass('Order #1 anchor #4,762,303 finality', `isInBestChain=true, confirmationWork=${confWork.toString()}`);
  } catch (e) {
    fail('ZcashHeaderRelay 18-header verification', e instanceof Error ? e.message : String(e));
  }
}

async function checkOrder1AndGroth16() {
  console.log('\n[4/7] Live Order #1 Settled(PaymentProven) & Live RISC Zero 3.1.0 Groth16 Verify');
  try {
    const o1 = await callView(CONTRACTS.ZeckoutOrders, ORDERS_ABI, 'order', [EXPECTED.order1Id]);
    assertEq(o1.status, 3, 'Order #1 status (Settled=3)');
    assertEq(o1.settlementKind, 2, 'Order #1 settlementKind (PaymentProven=2)');
    assertEq(o1.mode, 2, 'Order #1 mode (ProofOnly=2)');
    assertEq(o1.masked, true, 'Order #1 masked');
    assertEq(o1.zatoshiOrMask, EXPECTED.order1MaskedAmount, 'Order #1 masked M');
    pass(
      'Live Order #1 state',
      `ProofOnly · Masked M=${o1.zatoshiOrMask.toString()} · Settled(PaymentProven) -> payee ${o1.payee}`,
    );

    // Live eth_call Groth16 verify on valid proof
    const verifyData = encodeFunctionData({
      abi: VERIFIER_ABI,
      functionName: 'verify',
      args: [EXPECTED.journal1, EXPECTED.seal1],
    });
    const okRes = await rpcRequest('eth_call', [{ to: CONTRACTS.ZcashMaskedPaymentVerifier, data: verifyData }, 'latest']);
    if (!okRes.ok) throw new Error(`Valid NU8 Groth16 proof reverted: ${okRes.revertSelector ?? okRes.message}`);
    const [branchId, , , , maskedAmount, anchorWork] = decodeAbiParameters(
      [
        { type: 'uint32' },
        { type: 'bytes32' },
        { type: 'bytes32' },
        { type: 'bytes32' },
        { type: 'uint64' },
        { type: 'uint256' },
      ],
      okRes.result,
    );
    assertEq(branchId, EXPECTED.nu8BranchId, 'verified branchId');
    assertEq(maskedAmount, EXPECTED.order1MaskedAmount, 'verified maskedAmount');
    pass(
      'Live Groth16 3.1.0 verify() on Chain 97',
      `branch=0x${branchId.toString(16)}, anchorWork=${anchorWork.toString()} (via ${okRes.url})`,
    );

    // Live eth_call 1-bit journal tamper -> MUST revert 0x439cc0cd VerificationFailed()
    const tamperedJournal = flipHexByte(EXPECTED.journal1, 188);
    const badData = encodeFunctionData({
      abi: VERIFIER_ABI,
      functionName: 'verify',
      args: [tamperedJournal, EXPECTED.seal1],
    });
    const badRes = await rpcRequest('eth_call', [{ to: CONTRACTS.ZcashMaskedPaymentVerifier, data: badData }, 'latest']);
    if (badRes.ok || badRes.revertSelector !== '0x439cc0cd') {
      throw new Error(`Expected VerificationFailed (0x439cc0cd), got ok=${badRes.ok} selector=${badRes.revertSelector}`);
    }
    pass('1-bit journal tamper rejected on-chain', 'reverted exact VerificationFailed() 0x439cc0cd');
  } catch (e) {
    fail('Order #1 & Groth16 verification', e instanceof Error ? e.message : String(e));
  }
}

async function checkOrder2PendingRefundLock() {
  console.log('\n[5/7] Live Order #2 Pending & Seller refund() Lock (0x8d4c50e5)');
  try {
    const o2 = await callView(CONTRACTS.ZeckoutOrders, ORDERS_ABI, 'order', [EXPECTED.order2Id]);
    assertEq(o2.status, 2, 'Order #2 status (Pending=2)');
    assertEq(o2.mode, 0, 'Order #2 mode (PayerEnforceable=0)');
    assertEq(o2.masked, false, 'Order #2 masked (plain=false)');
    pass('Live Order #2 state', `PayerEnforceable · Plain ${o2.zatoshiOrMask.toString()} zat · Pending`);

    const refundData = encodeFunctionData({
      abi: ORDERS_ABI,
      functionName: 'refund',
      args: [EXPECTED.order2Id],
    });
    const res = await rpcRequest('eth_call', [
      { to: CONTRACTS.ZeckoutOrders, from: o2.opener, data: refundData },
      'latest',
    ]);
    if (res.ok || res.revertSelector !== '0x8d4c50e5') {
      throw new Error(`Expected SettlementIsPending (0x8d4c50e5), got ok=${res.ok} selector=${res.revertSelector}`);
    }
    pass('Order #2 seller refund() blocked on-chain', 'reverted exact SettlementIsPending(bytes32) 0x8d4c50e5');
  } catch (e) {
    fail('Order #2 Pending & refund lock', e instanceof Error ? e.message : String(e));
  }
}

async function checkOrder3ReplayDefense() {
  console.log('\n[6/7] Live Order #3 Cross-Order Proof Replay Defense (0x0a85dcc5)');
  try {
    const proveData = encodeFunctionData({
      abi: ORDERS_ABI,
      functionName: 'prove',
      args: [EXPECTED.order3Id, EXPECTED.journal1, EXPECTED.seal1],
    });
    const res = await rpcRequest('eth_call', [{ to: CONTRACTS.ZeckoutOrders, data: proveData }, 'latest']);
    if (res.ok || res.revertSelector !== '0x0a85dcc5') {
      throw new Error(`Expected ReferenceMismatch (0x0a85dcc5), got ok=${res.ok} selector=${res.revertSelector}`);
    }
    pass('Cross-order replay blocked on-chain', 'reverted exact ReferenceMismatch(bytes32) 0x0a85dcc5');
  } catch (e) {
    fail('Order #3 cross-order replay check', e instanceof Error ? e.message : String(e));
  }
}

async function checkZeroIndexerDualSource() {
  console.log('\n[7/7] Zcash Mainnet NU8 Zero-Indexer v0.2.0 Same-Height Dual-Source Consensus (independent of Chain-97 testnet)');
  if (process.argv.includes('--skip-zero-indexer')) {
    skip('Zero-Indexer v0.2.0 live check', 'skipped via --skip-zero-indexer');
    return;
  }
  try {
    const { crossVerifyZeroIndexers } = await import('../packages/sdk/dist/zeroIndexer.js');
    const consensus = await crossVerifyZeroIndexers(undefined, {
      expectedBranchId: '42e13092',
      expectedChainName: 'main',
      maxHeightDrift: 2,
      requireVendorDiversity: true,
      timeoutMs: 10_000,
    });
    if (!consensus.ok) {
      throw new Error(consensus.errors.join('; '));
    }
    for (const ep of consensus.results) {
      if (ep.ok && ep.info && ep.latestBlock) {
        pass(
          `Zero-Indexer ${ep.url}`,
          `vendor=${ep.info.vendor} (${ep.info.zcashdSubversion}), branch=0x${ep.info.consensusBranchId}, tip=#${ep.latestBlock.height.toString()}, ${ep.latencyMs}ms`,
        );
      }
    }
    pass(
      'Zero-Indexer v0.2.0 same-height dual-source consensus',
      `commonHeight=#${consensus.consensusHeight.toString()}, spread=${consensus.heightSpread.toString()}, vendorDiversity=${consensus.vendorDiversity}, hash=${consensus.consensusDisplayHash.slice(0, 16)}…, prevHash=${consensus.consensusDisplayPrevHash?.slice(0, 12)}…`,
    );
  } catch (e) {
    fail('Zero-Indexer v0.2.0 dual-source consensus', e instanceof Error ? e.message : String(e));
  }
}

async function main() {
  console.log('====================================================================');
  console.log('  Zeckout v3 — Zero-Wallet Live On-Chain & Zero-Indexer Audit');
  console.log('  BSC Testnet (Chain 97) + Zcash NU8 (0x42E13092)');
  console.log('====================================================================');

  await checkSourcifyAndBytecode();
  await checkWiring();
  await checkRelayHeaders();
  await checkOrder1AndGroth16();
  await checkOrder2PendingRefundLock();
  await checkOrder3ReplayDefense();
  await checkZeroIndexerDualSource();

  console.log('\n====================================================================');
  console.log(`  SUMMARY: ${passed} passed, ${skipped} skipped, ${failures} failed`);
  console.log('====================================================================');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Fatal audit error:', err);
  process.exit(1);
});
