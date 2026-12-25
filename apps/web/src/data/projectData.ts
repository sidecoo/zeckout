import rawVisibility from '../../../../visibility.json';
import rawEvidence from '../../../../evidence.json';
import rawBinancePegStats from '../../../../research/data/binance-peg-zec/stats.json';
import rawMainnetLightClient from '../../../../evidence/mainnet-lightclient.json';

export type VisibilityActor =
  | 'public'
  | 'counterparty'
  | 'watcher'
  | 'prover'
  | 'lightwalletd'
  | 'auditor';

export interface VisibilityFact {
  fact: string;
  visible_to: VisibilityActor[];
  granted_to?: VisibilityActor[];
  how: string;
}

export interface VisibilityMatrix {
  actors: VisibilityActor[];
  facts: VisibilityFact[];
}

export interface EvidenceRecord {
  kind: string;
  chain: string;
  ref: string;
  what: string;
  at: string;
}

export interface BinancePegStats {
  window: {
    first_block: number;
    last_block: number;
    first_ts_utc: string;
    last_ts_utc: string;
    blocks: number;
  };
  price_usd: number;
  transfers: {
    count: number;
    total_volume_zec: number;
    total_volume_usd: number;
    unique_senders: number;
    unique_receivers: number;
    unique_addresses: number;
    unique_tx: number;
  };
  daily_counts_utc: Record<string, number>;
  size_dist: {
    median_zec: number;
    p90_zec: number;
    p99_zec: number;
    max_zec: number;
    median_usd: number;
    p90_usd: number;
    p99_usd: number;
    count_over_1000_usd: number;
    count_over_10000_usd: number;
  };
  dex_overlap: {
    verified_pancake_pools_in_top25: string[];
    wallets_trading_with_those_pools: number;
    share_of_all_addresses: number;
  };
  example_anonymized: {
    address_anon: string;
    zec_transfers_in_window: number;
    in: number;
    out: number;
    distinct_zec_counterparties: number;
    other_token_erc20_transfer_events_in_window: number;
    distinct_other_tokens: number;
    outgoing_txs_in_window_nonce_delta: number;
    balance_history: [string, 'in' | 'out', number, number, string][];
  };
  token: {
    address: string;
    symbol: string;
    total_supply_zec: number;
  };
}

export interface MainnetLightClientHeaderMeta {
  height: number;
  hashInternal: string;
  hashDisplay: string;
  prevHashInternal: string;
  time: number;
  bits: number;
  bitsHex: string;
  merkleRoot: string;
  blockCommitments: string;
}

export interface MainnetLightClientEvidence {
  deployed: boolean;
  custody: string;
  chainId: number;
  network: string;
  zcashNetwork: string;
  deployedAtUtc?: string;
  dryRunVerifiedAtUtc?: string;
  gasPriceGwei?: number;
  totalGasUsed?: string;
  totalCostBnb?: string;
  dryRunSummary?: {
    forkRpc: string;
    gasPriceGwei: number;
    equihashGas: string;
    relayGas: string;
    submitHeadersGas: string;
    totalGas: string;
    estimatedCostBnb: string;
    headersCount: number;
    checkpointHeight: number;
    verifiedTipHeight: number;
    chainWork: string;
    tamperRevertSelector: string;
  };
  contracts: null | {
    ZcashEquihash: {
      address: string;
      deployTx: string;
      gasUsed: string;
      bscscanUrl: string;
      sourcifyUrl: string;
    };
    ZcashHeaderRelay: {
      address: string;
      deployTx: string;
      gasUsed: string;
      bscscanUrl: string;
      sourcifyUrl: string;
    };
  };
  submitHeadersTx: null | {
    txHash: string;
    gasUsed: string;
    bscscanUrl: string;
  };
  checkpoint?: {
    height: number;
    hashInternal: string;
    hashDisplay: string;
  };
  verifiedTip?: {
    height: number;
    hashInternal: string;
    hashDisplay: string;
    chainWork: string;
  };
  verifiedHeaders: MainnetLightClientHeaderMeta[];
  tamperRevertSelector?: string;
}

export const visibilityData = rawVisibility as VisibilityMatrix;
export const evidenceData = rawEvidence as EvidenceRecord[];
export const binancePegStats = rawBinancePegStats as unknown as BinancePegStats;
export const mainnetLightClientData = rawMainnetLightClient as unknown as MainnetLightClientEvidence;

export const MEASURED_BENCHMARKS = {
  bscGroth16VerifierGas: 237_811,
  bscGroth16EstimateGas: 256_483,
  bscLiveProveGas: 349_890,
  bscLiveFinalizeGas: 91_475,
  bscBlake2bPrecompileGas: 4_398,
  openOrderAvgGas: 233_790,
  releaseWithSigAvgGas: 48_954,
  finalizeAvgGas: 40_391,
  foundryUnitTests: 30,
  foundryInvariantSuites: 1,
  foundryInvariantTests: 4,
  foundryLocalTests: 31,
  foundryInvariantCalls: 2_048,
  foundryBscForkTests: 5,
  foundryTotalTests: 36,
  mutationsKilled: 5,
  mutationsTotal: 5,
  slitherGenuineVulns: 0,
  sdkTests: 29,
  watcherTests: 13,
  zip316OfficialVectors: 60,
  zkvmV2ProveSeconds: 3_111.6,
  zkvmV3ProveSeconds: 360.9,
  zkvmV3Speedup: '8.62x',
  nu8BranchId: '0x42E13092',
  nu8PlainImageId: '0xf3ccc7f740d8c8b609b05414444e50092004fe29ba25296b85d8c19c90dd6c7d',
  nu8MaskedImageId: '0x738bfeaebe350b2ab29d96fe0b3d7f2176b573f65bfd338bc3fe46f42a98de1e',
  nu8V3PlainImageId: '0xfadfa5d52e33182904194e79f1bbcbd38c01b0ae610048c867e24190ef246374',
  nu8V3MaskedImageId: '0xf133ed870b84108e89149e68646e0fe65b3dd5f573ee159af00f13ba801f0796',
  day1FaucetTxid: '8f71f63e6cb9dcef7d7c93e66d4c192fca2ba3391e2a995daea4ede27bd63a49',
  day1FaucetHeight: 4_758_582,
  day1FaucetAmountTaz: '0.125 TAZ',
} as const;

export interface LiveContractDeployment {
  name: string;
  role: string;
  address: string;
  deployTx: string;
  verification: string;
  sourcifyUrl?: string;
}

export const LIVE_BSC_TESTNET_CONTRACTS: readonly LiveContractDeployment[] = [
  {
    name: 'ZeckoutOrders',
    role: 'Escrow & ZcashFinalityGate (v2 live) — PayerEnforceable, ProofOnly & OpenerTrusted all ACTIVE on Chain 97; live Order #1 settled via NU8 Groth16 PaymentProven (no owner, no pause)',
    address: '0x3b25cDec0D652923921B34a9D5Cc261955f2B56b',
    deployTx: '0xa7ac28def281df0672c52710f589b7f68bc1f30f2a432c2dffec39f3afa2aa3e',
    verification: 'Sourcify exact_match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0x3b25cDec0D652923921B34a9D5Cc261955f2B56b',
  },
  {
    name: 'ZcashMaskedPaymentVerifier',
    role: 'ACTIVE on Chain 97 — pins real NU8 masked guest imageId (0x738bfeae…de1e), RISC Zero 3.1.0 selector 0xe71e6620, and NU8 branch 0x42E13092 (journal v2)',
    address: '0x62c83ED3b162774b414d56e30C81e8640FD93168',
    deployTx: '0xab8f4c3cf02ee34668521f2f3540761ecdaedc1d2e6eb03f9260b5014bbeac17',
    verification: 'Sourcify exact_match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0x62c83ED3b162774b414d56e30C81e8640FD93168',
  },
  {
    name: 'ZcashPaymentVerifier',
    role: 'ACTIVE & PROVEN on Chain 97 — pins real NU8 plain guest imageId (0xf3ccc7f7…6c7d), RISC Zero 3.1.0 selector 0xe71e6620, and NU8 branch 0x42E13092 (journal v1; live Order #2 proven & locked Pending)',
    address: '0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3',
    deployTx: '0x526fa850c4f778638c8dd3edb7dd88e3606aeb265f2df264af781b8933d9f49d',
    verification: 'Sourcify exact_match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0x3b40eD345572Cd2A89318a15F9a79C8E77A4b6A3',
  },
  {
    name: 'ZcashHeaderRelay',
    role: 'Zcash NU8 Testnet PoW light client (checkpoint #4,762,290; 18 real consecutive NU8 blocks relayed to tip #4,762,308, chainWork 2,467,727)',
    address: '0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0',
    deployTx: '0x9975a170ef3456eb5e4a095da9ebdd4e2a6a9196c9e9898fe019b62bab7b4dc8',
    verification: 'Sourcify match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0',
  },
  {
    name: 'ZcashEquihash',
    role: 'Equihash (200, 9) verifier via BSC BLAKE2b F precompile (0x09)',
    address: '0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4',
    deployTx: '0x65b380809647bb2a2e048ecc226d754416e38c5183b856c61955686cc1021aa0',
    verification: 'Sourcify match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0x0476a9Ff0108D5c92Fb829A3735e80620A3064D4',
  },
  {
    name: 'RiscZeroGroth16Verifier',
    role: 'Official unmodified RISC Zero v3.1.0 BN254 Groth16 verifier (selector 0xe71e6620, ownerless, zero admin/pause key — redeploy-on-bug policy)',
    address: '0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6',
    deployTx: '0xf969be1dec9a14f72307071706678d3c85685ddddd1579e0cf60e5100b608ed1',
    verification: 'Sourcify exact_match',
    sourcifyUrl: 'https://repo.sourcify.dev/97/0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6',
  },
] as const;

export const LIVE_BSC_TESTNET_SMOKE_TXS = [
  {
    label: 'ZeckoutOrders.open (Order #1 · ProofOnly · Masked M)',
    txHash: '0xeb75756c2d3e2d6ebb9c1893fedc21f3fb8c92e09a0c57b3efcc05fcb0ddf495',
    detail: 'Escrowed 0.0001 tBNB with masked M = 12259966637501236319 (zero Zcash address/amount on BSC)',
  },
  {
    label: 'ZcashHeaderRelay.submitHeaders (#4,762,291..4,762,308)',
    txHash: '0x7b25351265b1661f4db2b1fb78daef64dc02d5d60615887107bd807dff25e33d',
    detail: '18 real NU8 Equihash (200,9) headers verified via BLAKE2b 0x09 (tip #4,762,308 · chainWork 2,467,727)',
  },
  {
    label: 'ZeckoutOrders.prove (Live NU8 Groth16 3.1.0)',
    txHash: '0xb52eb21328f447a144c0e0d45bb2223189a13ebb62e93e554ab660402687bccf',
    detail: '349,890 gas · Verified real Zcash NU8 Ironwood 0.003 TAZ proof (0xe71e6620) & locked order Pending',
  },
  {
    label: 'ZeckoutOrders.finalize (Order #1 · Settled PaymentProven)',
    txHash: '0x51988c39d77da45701b41594048e092b038bbc700c479fd2b6ed6614c6d2d2a7',
    detail: '91,475 gas · Trustlessly settled Order #1 -> Settled(PaymentProven) & delivered 0.0001 tBNB to payee',
  },
  {
    label: 'ZeckoutOrders.prove (Order #2 · Plain NU8 · Live Pending)',
    txHash: '0xbec60bb102e6c126f3b089afe772fda872d7f251bd8780028942ba2ad3150416',
    detail: '349,748 gas · Verified real NU8 0.002 TAZ plain proof (0xf3ccc7f7…6c7d); kept Pending so refund() reverts SettlementIsPending (0x8d4c50e5)',
  },
] as const;

export const THREE_WAY_COMPARISON = [
  {
    dimension: 'Zcash txid written to BSC',
    binancePeg: 'N/A — transparent BEP-20 transfer log on BSC',
    centralOracle: 'Often logged or held by bridge custodian',
    zeckout: 'Zero — never written to BSC',
  },
  {
    dimension: 'Zcash address on BSC',
    binancePeg: 'Full 0x address + balance history public',
    centralOracle: 'Transparent deposit address or operator mapping',
    zeckout: 'Zero — only keccak256(salt32 || receiver43)',
  },
  {
    dimension: 'Viewing key exposure',
    binancePeg: 'Everything globally readable by default',
    centralOracle: 'Operator sees every customer deposit',
    zeckout: 'Zero on-chain; per-order UIVK isolated to 1 order',
  },
  {
    dimension: 'ZEC payment amount',
    binancePeg: 'Exact public ERC-20 value in every Transfer event',
    centralOracle: 'Visible to bridge + on-chain mint amount',
    zeckout: 'Masked M = (Z + R) mod 2^64 (uniform without salt)',
  },
  {
    dimension: 'If seller / operator vanishes',
    binancePeg: 'Custodial peg relies on Binance reserves',
    centralOracle: 'Buyer funds stuck — must trust operator to release',
    zeckout: 'Buyer self-proves via RISC Zero Groth16 + UIVK',
  },
  {
    dimension: 'Cross-token portfolio linkage',
    binancePeg: 'Exposed (e.g. 0xcec9…542e leaked 92 tokens / 224 txs)',
    centralOracle: 'Deposit address reuse links payer identity',
    zeckout: 'Shielded Ironwood spend hides payer Zcash history',
  },
] as const;
