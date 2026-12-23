import { describe, expect, it } from 'vitest';
import {
  buildGrpcWebOkResponse,
  crossVerifyZeroIndexers,
  decodeBlockIdProto,
  decodeCompactBlockSummaryProto,
  decodeGrpcWebResponse,
  decodeLightdInfoProto,
  encodeBlockIdProto,
  encodeCompactBlockSummaryProto,
  encodeGrpcWebFrame,
  encodeLightdInfoProto,
  NU8_CONSENSUS_BRANCH_ID,
  ZERO_INDEXER_V020_ENDPOINTS,
  type FetchLike,
} from '../src/index.js';

interface MockEndpointCfg {
  info?: Parameters<typeof encodeLightdInfoProto>[0];
  height?: bigint;
  hashByte?: number;
  prevHashByte?: number;
  /** Optional per-height hash overrides for GetBlock(height) tests (e.g., 1-block-offset forks). */
  blocksByHeight?: Record<string, { hashByte: number; prevHashByte?: number }>;
  httpStatus?: number;
  contentType?: string;
  grpcError?: number;
  omitTrailer?: boolean;
}

function makeMockFetch(handlers: Record<string, MockEndpointCfg>): FetchLike {
  return async (url: string, init?: RequestInit) => {
    const entry = Object.entries(handlers).find(([prefix]) => url.startsWith(prefix));
    if (!entry) {
      return new Response('not found', { status: 404 });
    }
    const cfg = entry[1];
    if (cfg.httpStatus && cfg.httpStatus !== 200) {
      return new Response('error', { status: cfg.httpStatus });
    }
    const ct = cfg.contentType ?? 'application/grpc-web+proto';
    if (cfg.grpcError !== undefined) {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: { 'content-type': ct, 'grpc-status': String(cfg.grpcError), 'grpc-message': 'forced_error' },
      });
    }
    if (url.endsWith('/GetLightdInfo')) {
      const msg = encodeLightdInfoProto(cfg.info ?? {});
      const body = cfg.omitTrailer ? encodeGrpcWebFrame(msg) : buildGrpcWebOkResponse(msg);
      return new Response(body as unknown as BodyInit, {
        status: 200,
        headers: { 'content-type': ct },
      });
    }
    if (url.endsWith('/GetLatestBlock')) {
      const h = cfg.height ?? 3_695_000n;
      const hash32 = new Uint8Array(32).fill(cfg.hashByte ?? 0xab);
      const msg = encodeBlockIdProto(h, hash32);
      const body = cfg.omitTrailer ? encodeGrpcWebFrame(msg) : buildGrpcWebOkResponse(msg);
      return new Response(body as unknown as BodyInit, {
        status: 200,
        headers: { 'content-type': ct },
      });
    }
    if (url.endsWith('/GetBlock')) {
      // Decode requested height from gRPC-Web frame (skip 5-byte frame header, parse BlockID height)
      const reqBytes = new Uint8Array((init?.body as Uint8Array) ?? new Uint8Array(0));
      let reqHeight = cfg.height ?? 3_695_000n;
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
      const override = cfg.blocksByHeight?.[reqHeight.toString()];
      const hash32 = new Uint8Array(32).fill(override?.hashByte ?? cfg.hashByte ?? 0xab);
      const prevHash32 = new Uint8Array(32).fill(override?.prevHashByte ?? cfg.prevHashByte ?? 0x11);
      const msg = encodeCompactBlockSummaryProto({
        height: reqHeight,
        hash32,
        prevHash32,
        time: 1_798_000_000,
      });
      const body = cfg.omitTrailer ? encodeGrpcWebFrame(msg) : buildGrpcWebOkResponse(msg);
      return new Response(body as unknown as BodyInit, {
        status: 200,
        headers: { 'content-type': ct },
      });
    }
    return new Response('unknown method', { status: 404 });
  };
}

describe('Zero-Indexer v0.2.0 gRPC-Web wire framing & same-height dual-source consensus', () => {
  it('exposes both Shielded Labs v0.2.0 endpoints by default', () => {
    expect(ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url)).toEqual([
      'https://zero.zec.rocks',
      'https://shield.fastz.cash',
    ]);
  });

  it('round-trips gRPC-Web framing, LightdInfo, BlockID, and CompactBlockSummary protobufs', () => {
    const infoBytes = encodeLightdInfoProto({
      version: '0.4.4',
      vendor: 'Ztreamer',
      chainName: 'main',
      consensusBranchId: NU8_CONSENSUS_BRANCH_ID,
      blockHeight: 3_695_123n,
      zcashdSubversion: '/Zakura:1.10.0/',
    });
    const decoded = decodeGrpcWebResponse(buildGrpcWebOkResponse(infoBytes));
    expect(decoded.grpcStatus).toBe(0);
    const info = decodeLightdInfoProto(decoded.message);
    expect(info.vendor).toBe('Ztreamer');
    expect(info.consensusBranchId).toBe(NU8_CONSENSUS_BRANCH_ID);

    const rawHash = new Uint8Array(32);
    rawHash[0] = 0x11;
    rawHash[31] = 0x99;
    const prevHash = new Uint8Array(32).fill(0x22);
    const blockId = decodeBlockIdProto(encodeBlockIdProto(3_695_123n, rawHash));
    expect(blockId.displayHashHex.startsWith('99')).toBe(true);
    expect(blockId.displayHashHex.endsWith('11')).toBe(true);

    const blk = decodeCompactBlockSummaryProto(
      encodeCompactBlockSummaryProto({ height: 3_695_123n, hash32: rawHash, prevHash32: prevHash, time: 12345 }),
    );
    expect(blk.height).toBe(3_695_123n);
    expect(blk.displayHashHex).toBe(blockId.displayHashHex);
    expect(blk.displayPrevHashHex).toBe('22'.repeat(32));
  });

  it('L1: rejects missing trailer/grpc-status, trailing garbage bytes, multiple data frames, and bad Content-Type', () => {
    const dataOnly = encodeGrpcWebFrame(new Uint8Array([1, 2, 3]));
    expect(() => decodeGrpcWebResponse(dataOnly)).toThrow(/missing required trailer/i);

    const valid = buildGrpcWebOkResponse(new Uint8Array([1, 2, 3]));
    const withGarbage = new Uint8Array(valid.length + 2);
    withGarbage.set(valid);
    expect(() => decodeGrpcWebResponse(withGarbage)).toThrow(/Trailing truncated/i);

    const twoDataFrames = new Uint8Array(dataOnly.length * 2 + 20);
    twoDataFrames.set(dataOnly, 0);
    twoDataFrames.set(dataOnly, dataOnly.length);
    expect(() => decodeGrpcWebResponse(twoDataFrames, '0')).toThrow(/Multiple gRPC-Web data frames/i);
  });

  it('passes dual-source consensus with 1-block tip drift when GetBlock(minHeight) hash & prevHash match', async () => {
    const fetchImpl = makeMockFetch({
      'https://zero.zec.rocks': {
        info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
        height: 3_695_200n,
        hashByte: 0x42,
        prevHashByte: 0x10,
      },
      'https://shield.fastz.cash': {
        info: { vendor: 'Ztreamer', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
        height: 3_695_201n, // 1 block ahead
        hashByte: 0x77,
        blocksByHeight: { '3695200': { hashByte: 0x42, prevHashByte: 0x10 } },
      },
    });

    const res = await crossVerifyZeroIndexers(undefined, { fetchImpl });
    expect(res.ok).toBe(true);
    expect(res.healthyCount).toBe(2);
    expect(res.vendorDiversity).toBe(true);
    expect(res.consensusHeight).toBe(3_695_200n);
    expect(res.consensusDisplayHash).toBe('42'.repeat(32));
    expect(res.consensusDisplayPrevHash).toBe('10'.repeat(32));
    expect(res.heightSpread).toBe(1n);
  });

  it('H1: detects 1-block-offset split-view fork via GetBlock(minHeight) BLOCK_HASH_CONFLICT & PREV_HASH_CONFLICT', async () => {
    // Endpoint A at #100 has hash 0xaa; Endpoint B at #101 has a DIFFERENT fork block 0xbb at #100!
    const fork = await crossVerifyZeroIndexers(undefined, {
      fetchImpl: makeMockFetch({
        'https://zero.zec.rocks': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_100n,
          hashByte: 0xaa,
          prevHashByte: 0x01,
        },
        'https://shield.fastz.cash': {
          info: { vendor: 'Ztreamer', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_101n,
          hashByte: 0xcc,
          blocksByHeight: { '3695100': { hashByte: 0xbb, prevHashByte: 0x02 } },
        },
      }),
    });
    expect(fork.ok).toBe(false);
    expect(fork.errors.some((e) => e.includes('BLOCK_HASH_CONFLICT'))).toBe(true);
    expect(fork.errors.some((e) => e.includes('PREV_HASH_CONFLICT'))).toBe(true);
  });

  it('M3/L1/L2: rejects duplicate URLs, identical vendor without diversity, missing trailer, empty branch, or wrong Content-Type', async () => {
    // Duplicate URL passed twice cannot satisfy minQuorum=2
    const dup = await crossVerifyZeroIndexers(
      ['https://zero.zec.rocks', 'https://zero.zec.rocks/'],
      {
        fetchImpl: makeMockFetch({
          'https://zero.zec.rocks': {
            info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
            height: 3_695_200n,
            hashByte: 0x42,
          },
        }),
      },
    );
    expect(dup.ok).toBe(false);
    expect(dup.errors.some((e) => e.includes('Duplicate'))).toBe(true);

    // Same vendor on both endpoints fails requireVendorDiversity (default true)
    const sameVendor = await crossVerifyZeroIndexers(undefined, {
      fetchImpl: makeMockFetch({
        'https://zero.zec.rocks': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
          hashByte: 0x42,
        },
        'https://shield.fastz.cash': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
          hashByte: 0x42,
        },
      }),
    });
    expect(sameVendor.ok).toBe(false);
    expect(sameVendor.errors.some((e) => e.includes('Vendor diversity'))).toBe(true);

    // Missing trailer frame rejected
    const noTrailer = await crossVerifyZeroIndexers(undefined, {
      fetchImpl: makeMockFetch({
        'https://zero.zec.rocks': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
          omitTrailer: true,
        },
        'https://shield.fastz.cash': {
          info: { vendor: 'Ztreamer', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
        },
      }),
    });
    expect(noTrailer.ok).toBe(false);
    expect(noTrailer.healthyCount).toBe(1);

    // Empty expectedBranchId rejected (L2)
    const emptyBranch = await crossVerifyZeroIndexers(undefined, {
      expectedBranchId: '',
      fetchImpl: makeMockFetch({
        'https://zero.zec.rocks': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
        },
        'https://shield.fastz.cash': {
          info: { vendor: 'Ztreamer', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
        },
      }),
    });
    expect(emptyBranch.ok).toBe(false);
    expect(emptyBranch.errors.some((e) => e.includes('Invalid expectedBranchId'))).toBe(true);

    // Wrong Content-Type rejected
    const badCt = await crossVerifyZeroIndexers(undefined, {
      fetchImpl: makeMockFetch({
        'https://zero.zec.rocks': {
          info: { vendor: 'ECC LightWalletD', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
          contentType: 'text/html',
        },
        'https://shield.fastz.cash': {
          info: { vendor: 'Ztreamer', chainName: 'main', consensusBranchId: NU8_CONSENSUS_BRANCH_ID },
          height: 3_695_200n,
        },
      }),
    });
    expect(badCt.ok).toBe(false);
    expect(badCt.healthyCount).toBe(1);
  });
});
