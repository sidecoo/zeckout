import { describe, expect, it } from 'vitest';
import {
  buildGrpcWebOkResponse,
  encodeBlockIdProto,
  encodeCompactBlockSummaryProto,
  encodeLightdInfoProto,
  NU8_CONSENSUS_BRANCH_ID,
  type FetchLike,
} from '@zeckout/sdk';
import {
  createZeroIndexerCrossCheckedScanner,
  getTestnetReadOnlyConfig,
  ZeckoutWatcher,
  type LightwalletScanner,
  type RelayInclusionReader,
  type ReleaseSigner,
} from '../src/index.js';

function makeDualMockFetch(opts: {
  h1: bigint;
  h2: bigint;
  hashByte1: number;
  hashByte2: number;
  blockAtMinHash1?: number;
  blockAtMinHash2?: number;
  chain1?: string;
  chain2?: string;
  branch2?: string;
}): FetchLike {
  return async (url: string, init?: RequestInit) => {
    const isFirst = url.startsWith('https://zero.zec.rocks');
    const info = encodeLightdInfoProto({
      vendor: isFirst ? 'ECC LightWalletD' : 'Ztreamer',
      chainName: isFirst ? (opts.chain1 ?? 'main') : (opts.chain2 ?? 'main'),
      consensusBranchId: isFirst ? NU8_CONSENSUS_BRANCH_ID : (opts.branch2 ?? NU8_CONSENSUS_BRANCH_ID),
      zcashdSubversion: isFirst ? '/Zebra:8.0.0/' : '/Zakura:1.10.0/',
    });
    const height = isFirst ? opts.h1 : opts.h2;
    const hash32 = new Uint8Array(32).fill(isFirst ? opts.hashByte1 : opts.hashByte2);
    let body: Uint8Array;
    if (url.endsWith('/GetLightdInfo')) {
      body = buildGrpcWebOkResponse(info);
    } else if (url.endsWith('/GetLatestBlock')) {
      body = buildGrpcWebOkResponse(encodeBlockIdProto(height, hash32));
    } else {
      // GetBlock(reqHeight)
      const reqBytes = new Uint8Array((init?.body as Uint8Array) ?? new Uint8Array(0));
      let reqHeight = height;
      if (reqBytes.length > 6 && reqBytes[5] === 0x08) {
        let v = 0n;
        let shift = 0n;
        for (let i = 6; i < reqBytes.length; i++) {
          const b = reqBytes[i]!;
          v |= BigInt(b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7n;
        }
        reqHeight = v;
      }
      const blkHash = new Uint8Array(32).fill(
        isFirst
          ? (opts.blockAtMinHash1 ?? opts.hashByte1)
          : (opts.blockAtMinHash2 ?? opts.hashByte2),
      );
      const prevHash = new Uint8Array(32).fill(0x11);
      body = buildGrpcWebOkResponse(
        encodeCompactBlockSummaryProto({ height: reqHeight, hash32: blkHash, prevHash32: prevHash, time: 1_798_000_000 }),
      );
    }
    return new Response(body as unknown as BodyInit, {
      status: 200,
      headers: { 'content-type': 'application/grpc-web+proto' },
    });
  };
}

function makeStubScanner(tip: number): LightwalletScanner {
  return {
    getLatestHeight: async () => tip,
    scanCompactHits: async () => [],
    fetchAndDecryptNote: async () => null,
  };
}

describe('Watcher Zero-Indexer v0.2.0 same-height dual-source guard & ZeckoutWatcher wiring', () => {
  it('supports switching between lightwalletd and zero-indexer-dual via config env', () => {
    const def = getTestnetReadOnlyConfig({});
    expect(def.dataSourceMode).toBe('lightwalletd');
    expect(def.zeroIndexerEndpoints).toEqual([
      'https://zero.zec.rocks',
      'https://shield.fastz.cash',
    ]);

    const dual = getTestnetReadOnlyConfig({
      ZECKOUT_DATA_SOURCE: 'zero-indexer-dual',
      ZECKOUT_ZERO_INDEXER_ENDPOINTS: 'https://zero.zec.rocks, https://shield.fastz.cash',
    });
    expect(dual.dataSourceMode).toBe('zero-indexer-dual');
    expect(dual.zeroIndexerEndpoints).toHaveLength(2);
  });

  it('allows scanning and caps tip height when both Zero-Indexer sources agree at minHeight', async () => {
    const guarded = createZeroIndexerCrossCheckedScanner(makeStubScanner(3_695_201), {
      expectedChainName: 'main',
      fetchImpl: makeDualMockFetch({
        h1: 3_695_200n,
        h2: 3_695_201n,
        hashByte1: 0x33,
        hashByte2: 0x99,
        blockAtMinHash1: 0x33,
        blockAtMinHash2: 0x33,
      }),
    });

    const tip = await guarded.getLatestHeight();
    expect(tip).toBe(3_695_200);
    expect(guarded.getLastConsensus()?.ok).toBe(true);
    expect(guarded.getLastConsensus()?.vendorDiversity).toBe(true);
  });

  it('fails closed inside ZeckoutWatcher.pollOnce() on 1-block-offset split-view fork or chain mismatch', async () => {
    const dummyRelay: RelayInclusionReader = {
      getHeaderState: async () => {
        throw new Error('unused');
      },
    };
    const dummySigner: ReleaseSigner = {
      address: '0x1111111111111111111111111111111111111111',
      signRelease: async () => {
        throw new Error('unused');
      },
    };

    // 1-block-offset fork wired directly through ZeckoutWatcherConfig.zeroIndexerGuard (H1 + H2)
    const forkWatcher = new ZeckoutWatcher({
      chainId: 97,
      verifyingContract: '0x3b25cDec0D652923921B34a9D5Cc261955f2B56b',
      minWork: 200_000n,
      scanner: makeStubScanner(3_695_200),
      zeroIndexerGuard: {
        expectedChainName: 'main',
        fetchImpl: makeDualMockFetch({
          h1: 3_695_200n,
          h2: 3_695_201n,
          hashByte1: 0x33,
          hashByte2: 0x77,
          blockAtMinHash1: 0x33,
          blockAtMinHash2: 0x44, // conflicting block at common height 3_695_200!
        }),
      },
      relayReader: dummyRelay,
      signer: dummySigner,
    });
    await expect(forkWatcher.pollOnce()).rejects.toThrow(/BLOCK_HASH_CONFLICT/);

    // Network mismatch (testnet watcher cannot silently accept mainnet indexers, H2)
    const wrongNetWatcher = new ZeckoutWatcher({
      chainId: 97,
      verifyingContract: '0x3b25cDec0D652923921B34a9D5Cc261955f2B56b',
      minWork: 200_000n,
      scanner: makeStubScanner(4_762_308),
      zeroIndexerGuard: {
        expectedChainName: 'test',
        fetchImpl: makeDualMockFetch({
          h1: 3_695_200n,
          h2: 3_695_200n,
          hashByte1: 0x33,
          hashByte2: 0x33,
          chain1: 'main',
          chain2: 'main',
        }),
      },
      relayReader: dummyRelay,
      signer: dummySigner,
    });
    await expect(wrongNetWatcher.pollOnce()).rejects.toThrow(/reported chain "main" \(expected "test"\)/);
  });

  it('fails closed when primary scanner drifts past maxHeightDrift from Zero-Indexer consensus', async () => {
    const guarded = createZeroIndexerCrossCheckedScanner(makeStubScanner(3_695_250), {
      expectedChainName: 'main',
      maxHeightDrift: 2,
      fetchImpl: makeDualMockFetch({
        h1: 3_695_200n,
        h2: 3_695_200n,
        hashByte1: 0x33,
        hashByte2: 0x33,
      }),
    });

    await expect(guarded.getLatestHeight()).rejects.toThrow(/drifted by 50 blocks/);
  });
});
