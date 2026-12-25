import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';

export const BSC_TESTNET_RPCS = [
  'https://bsc-testnet-rpc.publicnode.com',
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  'https://data-seed-prebsc-2-s1.bnbchain.org:8545',
] as const;

export const BSC_MAINNET_RPCS = [
  'https://bsc-dataseed.binance.org',
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-rpc.publicnode.com',
] as const;

export const RELAY_ABI = parseAbi([
  'function bestChainTip() view returns (bytes32 hash, uint256 height, uint256 chainWork)',
  'function isInBestChain(bytes32 hash) view returns (bool)',
  'function confirmationWork(bytes32 hash) view returns (uint256)',
  'function submitHeader(bytes header)',
]);

export const VERIFIER_PLAIN_ABI = parseAbi([
  'function verify(bytes journal, bytes seal) view returns ((uint32 branchId, bytes32 anchor, bytes32 paymentRef, bytes32 receiverCommitment, uint64 zatoshi) payment, uint256 anchorWork)',
  'function selector() view returns (bytes4)',
  'function imageId() view returns (bytes32)',
]);

export const VERIFIER_MASKED_ABI = parseAbi([
  'function verify(bytes journal, bytes seal) view returns ((uint32 branchId, bytes32 anchor, bytes32 paymentRef, bytes32 receiverCommitment, uint64 maskedAmount) payment, uint256 anchorWork)',
  'function selector() view returns (bytes4)',
  'function imageId() view returns (bytes32)',
]);

export const ORDERS_LIVE_ABI = parseAbi([
  'function order(bytes32 orderId) view returns ((address opener, uint8 assetKind, address asset, uint256 amountOrTokenId, address payee, bytes32 receiverCommitment, bool masked, uint64 zatoshiOrMask, uint64 deadline, uint64 droppedAt, address releaseKey, uint8 mode, address notify, uint8 status, uint8 settlementKind))',
  'function pendingSettlement(bytes32 orderId) view returns ((bytes32 anchor, uint64 readyHeight, uint64 readyTime))',
  'function prove(bytes32 orderId, bytes journal, bytes seal)',
  'function finalize(bytes32 orderId)',
  'function refund(bytes32 orderId)',
  'function release(bytes32 orderId)',
]);

/** Exact 4-byte custom error selectors computed from compiled Zeckout/Seam/RISC Zero 3.1.0 ABIs. */
const KNOWN_ERROR_SELECTORS: Record<string, string> = {
  '0x439cc0cd': 'VerificationFailed() [RISC Zero 3.1.0 Groth16]',
  '0x5d60eb51': 'SelectorMismatch(bytes4)',
  '0xb8b38d4c': 'SelectorMismatch(bytes4,bytes4)',
  '0xd2851c65': 'AnchorNotInBestChain(bytes32)',
  '0x0a85dcc5': 'ReferenceMismatch(bytes32)',
  '0x3bb199e4': 'ReceiverMismatch(bytes32)',
  '0x017c52dd': 'MaskedAmountMismatch(uint64,uint64)',
  '0x321c6aaa': 'AmountTooLow(uint64,uint64)',
  '0x8d4c50e5': 'SettlementIsPending(bytes32)',
  '0x93f7f198': 'ProofWindowOpen(bytes32,uint64)',
  '0x39619a1d': 'OrderNotOpen(bytes32)',
  '0x4b265f78': 'ReleaseNotAllowed(bytes32)',
  '0x41674c23': 'SettlementNotReady(bytes32,uint64,uint64)',
  '0xba7cd1da': 'NotFinal(bytes32,uint256,uint256)',
  '0xb132f215': 'InvalidEquihashSolution(uint8)',
  '0x93438daa': 'HashAboveTarget(bytes32,uint256)',
  '0x2610c78a': 'BadDifficultyBits(uint256,uint256)',
  '0x008c2566': 'BlockAlreadyKnown(bytes32)',
  '0x3116cbec': 'UnknownParent(bytes32)',
  '0x0f2450fa': 'BranchNotAllowed(uint256)',
  '0x08f59821': 'MalformedJournal()',
  '0x4e9e07ad': 'NotOpener(bytes32)',
};

export interface EthCallResult {
  ok: boolean;
  rpcUrl: string;
  latencyMs: number;
  returnData?: Hex;
  revertData?: Hex;
  /** Lowercase 4-byte custom error selector (`0x........`) when execution reverted with custom error data. */
  revertSelector?: string;
  revertLabel?: string;
}

export async function rawEthCall(
  params: { to: Address; data: Hex; from?: Address },
  rpcs: readonly string[] = BSC_TESTNET_RPCS,
): Promise<EthCallResult> {
  let lastNetworkErr = 'All BSC Testnet RPCs failed';
  for (const rpcUrl of rpcs) {
    const t0 = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [
            {
              to: params.to,
              data: params.data,
              ...(params.from ? { from: params.from } : {}),
            },
            'latest',
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        lastNetworkErr = `${rpcUrl} HTTP ${resp.status}`;
        continue;
      }
      const json = (await resp.json()) as {
        result?: Hex;
        error?: { code?: number; message?: string; data?: Hex | { data?: Hex } };
      };
      const latencyMs = Math.round(performance.now() - t0);
      if (json.result !== undefined) {
        return { ok: true, rpcUrl, latencyMs, returnData: json.result };
      }
      if (json.error) {
        const rawErrData =
          typeof json.error.data === 'string'
            ? json.error.data
            : typeof json.error.data === 'object' && json.error.data?.data
              ? json.error.data.data
              : undefined;
        const msg = json.error.message ?? '';
        const isExecutionRevert =
          (rawErrData && rawErrData.startsWith('0x') && rawErrData.length >= 10) ||
          json.error.code === 3 ||
          /revert/i.test(msg);
        // Non-revert JSON-RPC errors (e.g. -32005 rate limit, header not found) must fail over / throw,
        // NEVER masquerade as a passing contract revert (Red-Team H2).
        if (!isExecutionRevert) {
          lastNetworkErr = `${rpcUrl} RPC error ${json.error.code ?? ''}: ${msg || 'unknown error'}`;
          continue;
        }
        const sel = rawErrData && rawErrData.length >= 10 ? rawErrData.slice(0, 10).toLowerCase() : undefined;
        const mapped = sel && KNOWN_ERROR_SELECTORS[sel];
        const label = mapped
          ? `${mapped} (${sel})`
          : sel
            ? `Contract revert (${sel}): ${msg || 'execution reverted'}`
            : msg || 'execution reverted';
        return {
          ok: false,
          rpcUrl,
          latencyMs,
          ...(rawErrData ? { revertData: rawErrData } : {}),
          ...(sel ? { revertSelector: sel } : {}),
          revertLabel: label,
        };
      }
      lastNetworkErr = `${rpcUrl} malformed JSON-RPC response (neither result nor error)`;
    } catch (e) {
      lastNetworkErr = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastNetworkErr);
}

export interface LiveRelayTip {
  hash: Hex;
  height: bigint;
  chainWork: bigint;
  rpcUrl: string;
  latencyMs: number;
}

export async function fetchLiveRelayTip(
  relayAddress: Address,
  rpcs: readonly string[] = BSC_TESTNET_RPCS,
): Promise<LiveRelayTip> {
  const data = encodeFunctionData({ abi: RELAY_ABI, functionName: 'bestChainTip' });
  const res = await rawEthCall({ to: relayAddress, data }, rpcs);
  if (!res.ok || !res.returnData) {
    throw new Error(res.revertLabel ?? 'bestChainTip reverted');
  }
  const [hash, height, chainWork] = decodeFunctionResult({
    abi: RELAY_ABI,
    functionName: 'bestChainTip',
    data: res.returnData,
  });
  return { hash, height, chainWork, rpcUrl: res.rpcUrl, latencyMs: res.latencyMs };
}

export interface LiveOrderSnapshot {
  opener: Address;
  payee: Address;
  receiverCommitment: Hex;
  masked: boolean;
  zatoshiOrMask: bigint;
  deadline: bigint;
  mode: number;
  status: number;
  settlementKind: number;
  pendingAnchor: Hex;
  pendingReadyHeight: bigint;
  pendingReadyTime: bigint;
  rpcUrl: string;
  latencyMs: number;
}

export async function fetchLiveOrderSnapshot(
  ordersAddress: Address,
  orderId: Hex,
): Promise<LiveOrderSnapshot> {
  const orderCall = encodeFunctionData({ abi: ORDERS_LIVE_ABI, functionName: 'order', args: [orderId] });
  const pendingCall = encodeFunctionData({
    abi: ORDERS_LIVE_ABI,
    functionName: 'pendingSettlement',
    args: [orderId],
  });
  const [oRes, pRes] = await Promise.all([
    rawEthCall({ to: ordersAddress, data: orderCall }),
    rawEthCall({ to: ordersAddress, data: pendingCall }),
  ]);
  if (!oRes.ok || !oRes.returnData) throw new Error(oRes.revertLabel ?? 'order() call failed');
  if (!pRes.ok || !pRes.returnData) throw new Error(pRes.revertLabel ?? 'pendingSettlement() call failed');

  const o = decodeFunctionResult({ abi: ORDERS_LIVE_ABI, functionName: 'order', data: oRes.returnData });
  const p = decodeFunctionResult({
    abi: ORDERS_LIVE_ABI,
    functionName: 'pendingSettlement',
    data: pRes.returnData,
  });

  return {
    opener: o.opener,
    payee: o.payee,
    receiverCommitment: o.receiverCommitment,
    masked: o.masked,
    zatoshiOrMask: o.zatoshiOrMask,
    deadline: o.deadline,
    mode: o.mode,
    status: o.status,
    settlementKind: o.settlementKind,
    pendingAnchor: p.anchor,
    pendingReadyHeight: p.readyHeight,
    pendingReadyTime: p.readyTime,
    rpcUrl: oRes.rpcUrl,
    latencyMs: oRes.latencyMs,
  };
}

/** Mutates one byte at the specified offset of a 0x-prefixed hex string (for live adversarial attacks). */
export function flipHexByte(hex: Hex, byteOffsetFromStart: number): Hex {
  const body = hex.slice(2);
  const idx = byteOffsetFromStart * 2;
  if (idx + 2 > body.length) throw new Error('byteOffset out of range');
  const orig = parseInt(body.slice(idx, idx + 2), 16);
  const flipped = (orig ^ 0x01).toString(16).padStart(2, '0');
  return `0x${body.slice(0, idx)}${flipped}${body.slice(idx + 2)}` as Hex;
}

export interface DecodedVerifiedPayment {
  branchId: number;
  anchor: Hex;
  paymentRef: Hex;
  receiverCommitment: Hex;
  amountOrMask: bigint;
  anchorWork: bigint;
  rpcUrl: string;
  latencyMs: number;
}

export async function callLivePaymentVerifier(
  verifierAddress: Address,
  masked: boolean,
  journal: Hex,
  seal: Hex,
): Promise<
  | { ok: true; decoded: DecodedVerifiedPayment }
  | { ok: false; revertSelector?: string; revertLabel: string; latencyMs: number; rpcUrl: string }
> {
  const data = encodeFunctionData({
    abi: masked ? VERIFIER_MASKED_ABI : VERIFIER_PLAIN_ABI,
    functionName: 'verify',
    args: [journal, seal],
  });
  const res = await rawEthCall({ to: verifierAddress, data });
  if (!res.ok || !res.returnData) {
    return {
      ok: false,
      ...(res.revertSelector ? { revertSelector: res.revertSelector } : {}),
      revertLabel: res.revertLabel ?? 'Verification reverted',
      latencyMs: res.latencyMs,
      rpcUrl: res.rpcUrl,
    };
  }
  const [branchId, anchor, paymentRef, receiverCommitment, amountOrMask, anchorWork] = decodeAbiParameters(
    [
      { type: 'uint32' },
      { type: 'bytes32' },
      { type: 'bytes32' },
      { type: 'bytes32' },
      { type: 'uint64' },
      { type: 'uint256' },
    ],
    res.returnData,
  );
  return {
    ok: true,
    decoded: {
      branchId,
      anchor,
      paymentRef,
      receiverCommitment,
      amountOrMask,
      anchorWork,
      rpcUrl: res.rpcUrl,
      latencyMs: res.latencyMs,
    },
  };
}
