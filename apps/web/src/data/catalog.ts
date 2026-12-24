import {
  computeMaskedAmount,
  computeOrderId,
  computePaymentRef,
  computeReceiverCommitment,
  createWasmUivkDeriver,
  deriveAccountIndex,
  encodeOrchardOnlyUa,
  encodeOrchardOnlyUivk,
  encodeZip316,
  formatPaymentMemo,
  formatZatoshiAsZec,
  type Address,
  type Bytes32,
  type CheckoutPayload,
  type OnChainOrder,
  type OrderMode,
  type RelayHealth,
  type UivkReceiverDeriver,
  type ZcashNetwork,
} from '@zeckout/sdk';

export const BSC_TESTNET_CHAIN_ID = 97;
export const ZECKOUT_ORDERS_TESTNET: Address = '0x3b25cDec0D652923921B34a9D5Cc261955f2B56b';
export const SELLER_OPENER_ADDRESS: Address = '0x1111000000000000000000000000000000005e11';
export const SELLER_RELEASE_KEY: Address = '0x555500000000000000000000000000000000e12e';
export const DEMO_PAYEE_ADDRESS: Address = '0x222200000000000000000000000000000000b07e';
export const TEST_USDC_ADDRESS: Address = '0x33330000000000000000000000000000000000dC';
export const TEST_ACCESS_NFT_ADDRESS: Address = '0x7210000000000000000000000000000000000721';
export const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000';
export const DAY1_NU8_FAUCET_TXID =
  '8f71f63e6cb9dcef7d7c93e66d4c192fca2ba3391e2a995daea4ede27bd63a49';

export type TamperScenario =
  | 'honest'
  | 'tamper-uivk'
  | 'tamper-commitment'
  | 'tamper-mask'
  | 'multi-receiver-ua'
  | 'stale-relay';

export interface StoreProduct {
  id: string;
  sku: string;
  category: string;
  title: string;
  subtitle: string;
  bscAssetLabel: string;
  bscDeliverySpec: string;
  zecPriceDisplay: string;
  defaultMode: OrderMode;
  masked: boolean;
  zatoshi: bigint;
  assetKind: OnChainOrder['assetKind'];
  asset: Address;
  amountOrTokenId: bigint;
  openNonce: Bytes32;
  saltHex: Bytes32;
  /** Canonical 64-byte Orchard incoming viewing key (dk[32] || ivk[32]) */
  ivkHex: string;
  /** Real Pallas-curve 43-byte Orchard raw receiver derived by orchard 0.17 WASM */
  receiver43Hex: string;
  memoTag: string;
  highlights: readonly string[];
}

export interface OrderBundle {
  product: StoreProduct;
  payload: CheckoutPayload;
  onChain: OnChainOrder;
  receiver43: Uint8Array;
  uivkDeriver: UivkReceiverDeriver;
  relayHealth: RelayHealth;
  accountIndex: number;
  nowSeconds: number;
}

export const STORE_PRODUCTS: readonly StoreProduct[] = [
  {
    id: 'bep20-quota',
    sku: 'ZK-BEP20-01',
    category: 'BEP-20 ESCROW',
    title: 'RPC & Prover API Quota Pack',
    subtitle: '250 tUSDC escrowed on BSC Testnet. Settled privately with masked ZEC amount.',
    bscAssetLabel: '250 tUSDC',
    bscDeliverySpec: 'BEP-20 exact-transfer escrow (fee-on-transfer rejected)',
    zecPriceDisplay: '0.125 TAZ',
    defaultMode: 'PayerEnforceable',
    masked: true,
    zatoshi: 12_500_000n,
    assetKind: 'Erc20',
    asset: TEST_USDC_ADDRESS,
    amountOrTokenId: 250_000_000_000_000_000_000n,
    openNonce: ('0x' + 'a1'.repeat(32)) as Bytes32,
    saltHex: ('0x' + 'c1'.repeat(32)) as Bytes32,
    ivkHex:
      'd7e8f90a1b2c3d4e5f708192a3b4c5d6e7f8091a2b3c4d5e6f8091a2b3c4d5e66c89a6c3e0fd1a3754718eabc8e5021f3c597693b0cdea0724415e7b98b5d209',
    receiver43Hex:
      'b8bfc6cdd4dbe2e9f0f7feac8efabebcbfdc5694f13c34cebcc8287c455a94b83c8a8aeddd10ef271be023',
    memoTag: 'api-quota-250',
    highlights: [
      'Masked amount M = (Z + R) mod 2^64 hides ZEC price on BSC',
      'Matches Day-1 NU8 Ironwood testnet amount (0.125 TAZ)',
      'Fast EIP-712 release OR permissionless Groth16 proof',
    ],
  },
  {
    id: 'native-bnb-pass',
    sku: 'ZK-BNB-02',
    category: 'NATIVE BNB · PROOF-ONLY',
    title: 'Validator Relay Gas Credential',
    subtitle: '0.05 tBNB escrowed natively in ProofOnly mode — seller cannot release early.',
    bscAssetLabel: '0.05 tBNB',
    bscDeliverySpec: 'Native BNB custody with finalizeTo recovery path',
    zecPriceDisplay: '0.25 TAZ',
    defaultMode: 'ProofOnly',
    masked: false,
    zatoshi: 25_000_000n,
    assetKind: 'Native',
    asset: ZERO_ADDRESS,
    amountOrTokenId: 50_000_000_000_000_000n,
    openNonce: ('0x' + 'b2'.repeat(32)) as Bytes32,
    saltHex: ('0x' + 'd2'.repeat(32)) as Bytes32,
    ivkHex:
      '718293a4b5c6d7e8f90a1b2c3d4e5f708192a3b4c5d6e7f8091a2b3c4d5e6f803e5b7895b2cfec092643607d9ab7d4f10e2b4865829fbcd9f613304d6a87a42f',
    receiver43Hex:
      'a6adb4bbc2c9d0d7dee5ec02dae1ddcd2119c83f1b1611c523035ac9eb145a6ef3f8a316c310ef3e7b2730',
    memoTag: 'bnb-relay-pass',
    highlights: [
      'ProofOnly (releaseAllowed = false): settles strictly via Groth16',
      'Plain zatoshi journal v1 for public fixed-rate credentials',
      'Zero reliance on seller watcher or keeper uptime',
    ],
  },
  {
    id: 'erc721-access-key',
    sku: 'ZK-NFT-03',
    category: 'ERC-721 ACCESS PASS',
    title: 'Private Archive Node Key #0',
    subtitle: 'ERC-721 tokenId #0 escrowed directly on BSC Testnet without wrapped bridges.',
    bscAssetLabel: 'NFT #0',
    bscDeliverySpec: 'ERC-721 safeTransferFrom escrow (supports tokenId == 0)',
    zecPriceDisplay: '0.5 TAZ',
    defaultMode: 'PayerEnforceable',
    masked: true,
    zatoshi: 50_000_000n,
    assetKind: 'Erc721',
    asset: TEST_ACCESS_NFT_ADDRESS,
    amountOrTokenId: 0n,
    openNonce: ('0x' + 'e3'.repeat(32)) as Bytes32,
    saltHex: ('0x' + 'f3'.repeat(32)) as Bytes32,
    ivkHex:
      '031425364758697a8b9cadbecfe0f102132435465768798a9bacbdcedff00112a8c5e2ff1c39567390adcae704213e5b7895b2cfec092643607d9ab7d4f10e1d',
    receiver43Hex:
      'fc030a11181f262d343b421433bc20e88ac7e923482927645c8d55dc68649089a73da36bbd9b7d3900ba80',
    memoTag: 'node-key-0',
    highlights: [
      'Explicitly exercises ERC-721 tokenId == 0 custody invariant',
      'Fresh ZIP 32 per-order account index uint31(keccak256(orderId))',
      'Buyer receives per-order UIVK prior to sending shielded ZEC',
    ],
  },
  {
    id: 'zero-bnb-gas-starter',
    sku: 'ZK-GAS-04',
    category: '0-BNB GAS FUNDING · NATIVE BNB',
    title: '0-BNB New Wallet Gas Funding',
    subtitle:
      'Fund a brand-new 0-BNB address with native BNB gas from shielded ZEC — no CEX KYC, no 1Click bridge, no watchtower.',
    bscAssetLabel: '0.02 tBNB',
    bscDeliverySpec: 'Native BNB gas delivery to any fresh 0-BNB payee address',
    zecPriceDisplay: '0.1 TAZ',
    defaultMode: 'PayerEnforceable',
    masked: true,
    zatoshi: 10_000_000n,
    assetKind: 'Native',
    asset: ZERO_ADDRESS,
    amountOrTokenId: 20_000_000_000_000_000n,
    openNonce: ('0x' + 'f4'.repeat(32)) as Bytes32,
    saltHex: ('0x' + 'a4'.repeat(32)) as Bytes32,
    ivkHex:
      '444b525960676e757c838a91989fa6adb4bbc2c9d0d7dee5ecf3fa01080f161d2b197e5100000000000000000000000000000000000000000000000000000000',
    receiver43Hex:
      '14283c5064788ca0b4c8dc2386788a998e2df81ee046a806d819787c1ca6e98897fc593a3a373ccfa58fb7',
    memoTag: 'zero-bnb-gas',
    highlights: [
      'Zero-history onboarding: fresh 0-BNB wallet receives native BNB directly from ZeckoutOrders escrow',
      '100% shielded NU8 Ironwood payment with masked amount M = (Z + R) mod 2^64',
      'Backed by on-chain Equihash PoW + RISC Zero 3.1.0 Groth16 — no watchtower or bridge custody',
    ],
  },
];

const TAMPER_CANONICAL_IVK_HEX =
  '65768798a9bacbdcedfe0f2031425364758697a8b9cadbecfd0e1f3041526374a2bfdcf91633506d8aa7c4e1fe1b3855728facc9e603203d5a7794b1ceeb083b';

const SHARED_WASM_UIVK_DERIVER: UivkReceiverDeriver = createWasmUivkDeriver();

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function deterministicBytes(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = (seed * 31 + i * 17 + ((i * i) & 0xff)) & 0xff;
  }
  return out;
}

export function buildOrderBundle(
  product: StoreProduct,
  options?: {
    modeOverride?: OrderMode;
    nowSeconds?: number;
    deadlineOffsetSeconds?: number;
    payee?: Address;
  },
): OrderBundle {
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const mode = options?.modeOverride ?? product.defaultMode;
  const payee = options?.payee ?? DEMO_PAYEE_ADDRESS;
  const deadline = BigInt(nowSeconds + (options?.deadlineOffsetSeconds ?? 3600));

  const orderId = computeOrderId(SELLER_OPENER_ADDRESS, product.openNonce);
  const paymentRef = computePaymentRef(BSC_TESTNET_CHAIN_ID, ZECKOUT_ORDERS_TESTNET, orderId);
  const receiver43 = hexToBytes(product.receiver43Hex);
  const ivk64 = hexToBytes(product.ivkHex);

  const receiverCommitment = computeReceiverCommitment(product.saltHex, receiver43);
  const zatoshiOrMask = product.masked
    ? computeMaskedAmount(product.zatoshi, product.saltHex, paymentRef)
    : product.zatoshi;

  const receiverUa = encodeOrchardOnlyUa('testnet', receiver43);
  const uivk = encodeOrchardOnlyUivk('testnet', ivk64);
  const memo = formatPaymentMemo(paymentRef, product.memoTag);
  const accountIndex = deriveAccountIndex(orderId);

  const onChain: OnChainOrder = {
    opener: SELLER_OPENER_ADDRESS,
    assetKind: product.assetKind,
    asset: product.asset,
    amountOrTokenId: product.amountOrTokenId,
    payee,
    receiverCommitment,
    masked: product.masked,
    zatoshiOrMask,
    deadline,
    droppedAt: 0n,
    releaseKey: mode === 'ProofOnly' ? ZERO_ADDRESS : SELLER_RELEASE_KEY,
    mode,
    notify: ZERO_ADDRESS,
    status: 'Open',
    settlementKind: 'None',
  };

  const payload: CheckoutPayload = {
    chainId: BSC_TESTNET_CHAIN_ID,
    contractAddress: ZECKOUT_ORDERS_TESTNET,
    orderId,
    openNonce: product.openNonce,
    opener: SELLER_OPENER_ADDRESS,
    payee,
    assetKind: product.assetKind,
    asset: product.asset,
    amountOrTokenId: product.amountOrTokenId,
    masked: product.masked,
    zatoshi: product.zatoshi,
    zatoshiOrMask,
    saltHex: product.saltHex,
    receiverUa,
    ...(mode === 'OpenerTrusted' ? {} : { uivk }),
    deadline,
    mode,
    memo,
    zcashNetwork: 'testnet',
  };

  const uivkDeriver = SHARED_WASM_UIVK_DERIVER;

  const relayHealth: RelayHealth = {
    tipHeight: 4_762_308n,
    tipTime: nowSeconds - 42,
    lagSeconds: 42,
    maxAllowedLagSeconds: 600,
  };

  return {
    product,
    payload,
    onChain,
    receiver43,
    uivkDeriver,
    relayHealth,
    accountIndex,
    nowSeconds,
  };
}

export function applyTamperScenario(bundle: OrderBundle, scenario: TamperScenario): OrderBundle {
  if (scenario === 'honest') {
    return bundle;
  }

  const nextPayload: CheckoutPayload = { ...bundle.payload };
  const nextOnChain: OnChainOrder = { ...bundle.onChain };
  let nextRelay: RelayHealth = { ...bundle.relayHealth };

  if (scenario === 'tamper-uivk') {
    // Lying merchant substitutes a valid canonical ZIP 316 UIVK from a DIFFERENT account (TM A6 / ZK-RT-02).
    // Real orchard 0.17 WASM Pallas curve derivation computes a different pk_d -> UIVK_RECEIVER_MISMATCH.
    nextPayload.uivk = encodeOrchardOnlyUivk('testnet', hexToBytes(TAMPER_CANONICAL_IVK_HEX));
  } else if (scenario === 'tamper-commitment') {
    // On-chain receiverCommitment does not match keccak256(salt32 || receiver43)
    nextOnChain.receiverCommitment = ('0x' + 'de'.repeat(32)) as Bytes32;
  } else if (scenario === 'tamper-mask') {
    // Lying merchant alters on-chain M or zatoshi by +1 (TM A7)
    nextOnChain.zatoshiOrMask = (nextOnChain.zatoshiOrMask + 1n) & ((1n << 64n) - 1n);
  } else if (scenario === 'multi-receiver-ua') {
    // Merchant injects a Sapling + Orchard multi-receiver UA violating SPEC G11
    nextPayload.receiverUa = encodeZip316('utest', [
      { typecode: 0x02, data: deterministicBytes(43, 5) },
      { typecode: 0x03, data: bundle.receiver43 },
    ]);
  } else if (scenario === 'stale-relay') {
    // Header relay lags past maxAllowedLagSeconds (SPEC G09)
    nextRelay = {
      ...bundle.relayHealth,
      lagSeconds: 1420,
      tipTime: bundle.nowSeconds - 1420,
    };
  }

  return {
    ...bundle,
    payload: nextPayload,
    onChain: nextOnChain,
    relayHealth: nextRelay,
  };
}

export function formatZecAmount(zatoshi: bigint): string {
  return `${formatZatoshiAsZec(zatoshi)} TAZ`;
}

export function truncateHex(value: string, lead = 10, tail = 6): string {
  if (value.length <= lead + tail + 3) return value;
  return `${value.slice(0, lead)}…${value.slice(-tail)}`;
}
