/**
 * Zero-Indexer v0.2.0 dual-source gRPC-Web client & same-height consensus cross-verifier.
 *
 * Implements Shielded Labs' Dec 21 Zero-Indexer v0.2.0 endpoints (`https://zero.zec.rocks`
 * and `https://shield.fastz.cash`) over standard browser- and Node-compatible gRPC-Web
 * (`application/grpc-web+proto`, `cash.z.wallet.sdk.rpc.CompactTxStreamer`) with zero
 * third-party protobuf/gRPC runtime dependencies.
 *
 * Security hardening (THREAT-MODEL.md A15, Opus 5.5 audit H1/M3/L1/L2):
 * - Deduplicates normalized endpoints and enforces vendor diversity when quorum >= 2.
 * - Strict gRPC-Web framing: validates Content-Type, requires explicit `grpc-status` trailer
 *   or header (never defaults missing status to 0), rejects trailing truncated bytes and
 *   multi-frame unary responses.
 * - Same-height split-view / fork detection: fetches `GetBlock(minHeight)` from EVERY healthy
 *   endpoint and asserts byte-for-byte agreement on BOTH 32-byte block `hash` AND `prevHash`
 *   at the exact common height `minHeight`, even when endpoints sit 1–2 blocks apart at the tip.
 */

import { bytesToHex } from './crypto.js';

export const NU8_CONSENSUS_BRANCH_ID = '42e13092';

export interface ZeroIndexerEndpointSpec {
  id: string;
  label: string;
  url: string;
  expectedStack: string;
  network: 'mainnet' | 'testnet';
}

export const ZERO_INDEXER_V020_ENDPOINTS: readonly ZeroIndexerEndpointSpec[] = [
  {
    id: 'zero-zec-rocks',
    label: 'zero.zec.rocks (Shielded Labs / zec.rocks)',
    url: 'https://zero.zec.rocks',
    expectedStack: 'ECC LightWalletD + Zebra',
    network: 'mainnet',
  },
  {
    id: 'shield-fastz-cash',
    label: 'shield.fastz.cash (FastZ / Ztreamer)',
    url: 'https://shield.fastz.cash',
    expectedStack: 'Ztreamer + Zakura',
    network: 'mainnet',
  },
] as const;

export interface LightdInfo {
  version: string;
  vendor: string;
  taddrSupport: boolean;
  chainName: string;
  saplingActivationHeight: bigint;
  consensusBranchId: string;
  blockHeight: bigint;
  gitCommit: string;
  branch: string;
  buildDate: string;
  buildUser: string;
  estimatedHeight: bigint;
  zcashdBuild: string;
  zcashdSubversion: string;
  donationAddress: string;
}

export interface LatestBlockId {
  height: bigint;
  /** Raw 32-byte internal Zcash block hash as returned on wire (0x-prefixed). */
  hashHex: `0x${string}`;
  /** Byte-reversed display block hash (standard Zcash explorer byte order). */
  displayHashHex: string;
}

export interface CompactBlockSummary {
  height: bigint;
  hashHex: `0x${string}`;
  displayHashHex: string;
  prevHashHex: `0x${string}`;
  displayPrevHashHex: string;
  time: number;
}

export interface ZeroIndexerEndpointResult {
  url: string;
  ok: boolean;
  latencyMs: number;
  info?: LightdInfo;
  latestBlock?: LatestBlockId;
  commonBlock?: CompactBlockSummary;
  error?: string;
}

export interface ZeroIndexerConsensusResult {
  ok: boolean;
  checkedAtIso: string;
  quorumSize: number;
  healthyCount: number;
  consensusHeight?: bigint;
  consensusDisplayHash?: string;
  consensusDisplayPrevHash?: string;
  consensusBranchId?: string;
  chainName?: string;
  vendorDiversity: boolean;
  vendors: string[];
  heightSpread?: bigint;
  results: ZeroIndexerEndpointResult[];
  errors: string[];
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ZeroIndexerQueryOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export interface ZeroIndexerCrossVerifyOptions extends ZeroIndexerQueryOptions {
  /** Minimum number of distinct healthy endpoints required for quorum (default: 2). */
  minQuorum?: number;
  /** Expected lowercase 8-hex-char Zcash consensus branch ID (default: '42e13092' NU8). */
  expectedBranchId?: string;
  /** Optional expected chainName ('main' or 'test'). */
  expectedChainName?: string;
  /** Maximum tolerated block height delta between independent endpoints (default: 2). */
  maxHeightDrift?: number;
  /** Require at least 2 distinct server vendors when minQuorum >= 2 (default: true). */
  requireVendorDiversity?: boolean;
}

// -----------------------------------------------------------------------------
// Minimal strict gRPC-Web wire framing (flag:1 + length:4 BE + payload) & protobuf
// -----------------------------------------------------------------------------

export function encodeGrpcWebFrame(payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const frame = new Uint8Array(5 + payload.length);
  frame[0] = 0x00; // uncompressed data frame
  const len = payload.length >>> 0;
  frame[1] = (len >>> 24) & 0xff;
  frame[2] = (len >>> 16) & 0xff;
  frame[3] = (len >>> 8) & 0xff;
  frame[4] = len & 0xff;
  frame.set(payload, 5);
  return frame;
}

export interface DecodedGrpcWebResponse {
  message: Uint8Array;
  trailers: Record<string, string>;
  grpcStatus: number;
  grpcMessage: string;
}

export function decodeGrpcWebResponse(
  raw: Uint8Array,
  headerGrpcStatus?: string | null,
  headerGrpcMessage?: string | null,
): DecodedGrpcWebResponse {
  let offset = 0;
  let dataFrameCount = 0;
  let message: Uint8Array | null = null;
  let sawTrailerFrame = false;
  const trailers: Record<string, string> = {};
  const td = new TextDecoder();

  while (offset < raw.length) {
    if (offset + 5 > raw.length) {
      throw new Error(`Trailing truncated gRPC-Web bytes (${raw.length - offset} leftover bytes)`);
    }
    const flag = raw[offset]!;
    const len =
      ((raw[offset + 1]! << 24) |
        (raw[offset + 2]! << 16) |
        (raw[offset + 3]! << 8) |
        raw[offset + 4]!) >>>
      0;
    offset += 5;
    if (offset + len > raw.length) {
      throw new Error(`Truncated gRPC-Web frame (need ${len} bytes, have ${raw.length - offset})`);
    }
    const slice = raw.subarray(offset, offset + len);
    offset += len;

    if ((flag & 0x80) !== 0) {
      sawTrailerFrame = true;
      const text = td.decode(slice);
      for (const line of text.split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx > 0) {
          const k = line.slice(0, idx).trim().toLowerCase();
          const v = line.slice(idx + 1).trim();
          trailers[k] = v;
        }
      }
    } else if ((flag & 0x01) !== 0) {
      throw new Error('Compressed gRPC-Web frames are unsupported');
    } else {
      dataFrameCount++;
      if (dataFrameCount > 1) {
        throw new Error('Multiple gRPC-Web data frames received for unary RPC');
      }
      message = slice.slice();
    }
  }

  const rawStatus = trailers['grpc-status'] ?? headerGrpcStatus ?? null;
  if (rawStatus === null || rawStatus.trim() === '') {
    throw new Error(
      sawTrailerFrame
        ? 'gRPC-Web trailer frame missing grpc-status'
        : 'gRPC-Web response missing required trailer frame and grpc-status header',
    );
  }
  if (!/^\d+$/.test(rawStatus.trim())) {
    throw new Error(`Invalid grpc-status value: ${rawStatus}`);
  }
  const grpcStatus = Number.parseInt(rawStatus.trim(), 10);
  const grpcMessage = trailers['grpc-message'] ?? headerGrpcMessage ?? '';

  return {
    message: message ?? new Uint8Array(0),
    trailers,
    grpcStatus,
    grpcMessage,
  };
}

function readVarint(buf: Uint8Array, offset: number): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++]!;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: result, next: pos };
    shift += 7n;
    if (shift > 70n) throw new Error('Protobuf varint overflow');
  }
  throw new Error('Truncated protobuf varint');
}

function skipField(buf: Uint8Array, offset: number, wireType: number): number {
  if (wireType === 0) return readVarint(buf, offset).next;
  if (wireType === 1) {
    if (offset + 8 > buf.length) throw new Error('Truncated fixed64 field');
    return offset + 8;
  }
  if (wireType === 2) {
    const len = readVarint(buf, offset);
    const end = len.next + Number(len.value);
    if (end > buf.length) throw new Error('Truncated length-delimited field');
    return end;
  }
  if (wireType === 5) {
    if (offset + 4 > buf.length) throw new Error('Truncated fixed32 field');
    return offset + 4;
  }
  throw new Error(`Unsupported protobuf wireType: ${wireType}`);
}

export function decodeLightdInfoProto(buf: Uint8Array): LightdInfo {
  const td = new TextDecoder();
  const info: LightdInfo = {
    version: '',
    vendor: '',
    taddrSupport: false,
    chainName: '',
    saplingActivationHeight: 0n,
    consensusBranchId: '',
    blockHeight: 0n,
    gitCommit: '',
    branch: '',
    buildDate: '',
    buildUser: '',
    estimatedHeight: 0n,
    zcashdBuild: '',
    zcashdSubversion: '',
    donationAddress: '',
  };

  let offset = 0;
  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    offset = tag.next;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);

    if (wireType === 2) {
      const len = readVarint(buf, offset);
      const start = len.next;
      const end = start + Number(len.value);
      if (end > buf.length) throw new Error('Truncated protobuf length-delimited field');
      const text = td.decode(buf.subarray(start, end));
      offset = end;
      switch (fieldNumber) {
        case 1: info.version = text; break;
        case 2: info.vendor = text; break;
        case 4: info.chainName = text; break;
        case 6: info.consensusBranchId = text.toLowerCase().replace(/^0x/, ''); break;
        case 8: info.gitCommit = text; break;
        case 9: info.branch = text; break;
        case 10: info.buildDate = text; break;
        case 11: info.buildUser = text; break;
        case 13: info.zcashdBuild = text; break;
        case 14: info.zcashdSubversion = text; break;
        case 15: info.donationAddress = text; break;
        default: break;
      }
    } else if (wireType === 0) {
      const v = readVarint(buf, offset);
      offset = v.next;
      switch (fieldNumber) {
        case 3: info.taddrSupport = v.value !== 0n; break;
        case 5: info.saplingActivationHeight = v.value; break;
        case 7: info.blockHeight = v.value; break;
        case 12: info.estimatedHeight = v.value; break;
        default: break;
      }
    } else {
      offset = skipField(buf, offset, wireType);
    }
  }
  return info;
}

export function decodeBlockIdProto(buf: Uint8Array): LatestBlockId {
  let height = 0n;
  let sawHeight = false;
  let hash = new Uint8Array(0);
  let offset = 0;

  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    offset = tag.next;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);

    if (fieldNumber === 1 && wireType === 0) {
      const v = readVarint(buf, offset);
      height = v.value;
      sawHeight = true;
      offset = v.next;
    } else if (fieldNumber === 2 && wireType === 2) {
      const len = readVarint(buf, offset);
      const start = len.next;
      const end = start + Number(len.value);
      if (end > buf.length) throw new Error('Truncated BlockID hash field');
      hash = buf.slice(start, end);
      offset = end;
    } else {
      offset = skipField(buf, offset, wireType);
    }
  }

  if (!sawHeight || height === 0n) {
    throw new Error('BlockID missing non-zero height');
  }
  if (hash.length !== 32) {
    throw new Error(`Invalid BlockID hash length: expected 32 bytes, got ${hash.length}`);
  }
  const reversed = new Uint8Array(hash).reverse();
  return {
    height,
    hashHex: bytesToHex(hash),
    displayHashHex: bytesToHex(reversed).slice(2),
  };
}

/**
 * Decodes Zcash `CompactBlock` header fields returned by `CompactTxStreamer/GetBlock`:
 * field 2 = height (uint64), field 3 = hash (32B), field 4 = prevHash (32B), field 5 = time (uint32).
 */
export function decodeCompactBlockSummaryProto(buf: Uint8Array): CompactBlockSummary {
  let height = 0n;
  let sawHeight = false;
  let hash = new Uint8Array(0);
  let prevHash = new Uint8Array(0);
  let time = 0;
  let offset = 0;

  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    offset = tag.next;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);

    if (fieldNumber === 2 && wireType === 0) {
      const v = readVarint(buf, offset);
      height = v.value;
      sawHeight = true;
      offset = v.next;
    } else if (fieldNumber === 3 && wireType === 2) {
      const len = readVarint(buf, offset);
      const start = len.next;
      const end = start + Number(len.value);
      if (end > buf.length) throw new Error('Truncated CompactBlock hash field');
      hash = buf.slice(start, end);
      offset = end;
    } else if (fieldNumber === 4 && wireType === 2) {
      const len = readVarint(buf, offset);
      const start = len.next;
      const end = start + Number(len.value);
      if (end > buf.length) throw new Error('Truncated CompactBlock prevHash field');
      prevHash = buf.slice(start, end);
      offset = end;
    } else if (fieldNumber === 5 && wireType === 0) {
      const v = readVarint(buf, offset);
      time = Number(v.value);
      offset = v.next;
    } else {
      offset = skipField(buf, offset, wireType);
    }
  }

  if (!sawHeight || height === 0n) {
    throw new Error('CompactBlock missing non-zero height');
  }
  if (hash.length !== 32) {
    throw new Error(`Invalid CompactBlock hash length: expected 32 bytes, got ${hash.length}`);
  }
  if (prevHash.length !== 32) {
    throw new Error(`Invalid CompactBlock prevHash length: expected 32 bytes, got ${prevHash.length}`);
  }

  return {
    height,
    hashHex: bytesToHex(hash),
    displayHashHex: bytesToHex(new Uint8Array(hash).reverse()).slice(2),
    prevHashHex: bytesToHex(prevHash),
    displayPrevHashHex: bytesToHex(new Uint8Array(prevHash).reverse()).slice(2),
    time,
  };
}

// -----------------------------------------------------------------------------
// Protobuf encoders (used for GetBlock requests & offline unit tests)
// -----------------------------------------------------------------------------

function writeVarint(v: bigint, out: number[]): void {
  let n = v;
  if (n < 0n) throw new Error('Negative varint unsupported');
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    out.push(byte);
  } while (n > 0n);
}

function writeStringField(fieldNumber: number, value: string, out: number[]): void {
  if (!value) return;
  const bytes = new TextEncoder().encode(value);
  writeVarint(BigInt((fieldNumber << 3) | 2), out);
  writeVarint(BigInt(bytes.length), out);
  for (const b of bytes) out.push(b);
}

function writeBytesField(fieldNumber: number, value: Uint8Array, out: number[]): void {
  writeVarint(BigInt((fieldNumber << 3) | 2), out);
  writeVarint(BigInt(value.length), out);
  for (const b of value) out.push(b);
}

function writeVarintField(fieldNumber: number, value: bigint, out: number[]): void {
  if (value === 0n) return;
  writeVarint(BigInt((fieldNumber << 3) | 0), out);
  writeVarint(value, out);
}

export function encodeLightdInfoProto(info: Partial<LightdInfo>): Uint8Array {
  const out: number[] = [];
  if (info.version) writeStringField(1, info.version, out);
  if (info.vendor) writeStringField(2, info.vendor, out);
  if (info.taddrSupport) writeVarintField(3, 1n, out);
  if (info.chainName) writeStringField(4, info.chainName, out);
  if (info.saplingActivationHeight) writeVarintField(5, info.saplingActivationHeight, out);
  if (info.consensusBranchId) writeStringField(6, info.consensusBranchId, out);
  if (info.blockHeight) writeVarintField(7, info.blockHeight, out);
  if (info.gitCommit) writeStringField(8, info.gitCommit, out);
  if (info.branch) writeStringField(9, info.branch, out);
  if (info.buildDate) writeStringField(10, info.buildDate, out);
  if (info.buildUser) writeStringField(11, info.buildUser, out);
  if (info.estimatedHeight) writeVarintField(12, info.estimatedHeight, out);
  if (info.zcashdBuild) writeStringField(13, info.zcashdBuild, out);
  if (info.zcashdSubversion) writeStringField(14, info.zcashdSubversion, out);
  if (info.donationAddress) writeStringField(15, info.donationAddress, out);
  return Uint8Array.from(out);
}

export function encodeBlockIdProto(height: bigint, hash32?: Uint8Array): Uint8Array {
  const out: number[] = [];
  writeVarintField(1, height, out);
  if (hash32 !== undefined) {
    if (hash32.length !== 32) throw new Error('BlockID hash must be 32 bytes');
    writeBytesField(2, hash32, out);
  }
  return Uint8Array.from(out);
}

export function encodeCompactBlockSummaryProto(params: {
  height: bigint;
  hash32: Uint8Array;
  prevHash32: Uint8Array;
  time?: number;
}): Uint8Array {
  if (params.hash32.length !== 32) throw new Error('CompactBlock hash must be 32 bytes');
  if (params.prevHash32.length !== 32) throw new Error('CompactBlock prevHash must be 32 bytes');
  const out: number[] = [];
  writeVarintField(2, params.height, out);
  writeBytesField(3, params.hash32, out);
  writeBytesField(4, params.prevHash32, out);
  if (params.time) writeVarintField(5, BigInt(params.time), out);
  return Uint8Array.from(out);
}

export function buildGrpcWebOkResponse(messageBytes: Uint8Array): Uint8Array {
  const dataFrame = encodeGrpcWebFrame(messageBytes);
  const trailerBytes = new TextEncoder().encode('grpc-status:0\r\n');
  const trailerFrame = new Uint8Array(5 + trailerBytes.length);
  trailerFrame[0] = 0x80;
  trailerFrame[1] = (trailerBytes.length >>> 24) & 0xff;
  trailerFrame[2] = (trailerBytes.length >>> 16) & 0xff;
  trailerFrame[3] = (trailerBytes.length >>> 8) & 0xff;
  trailerFrame[4] = trailerBytes.length & 0xff;
  trailerFrame.set(trailerBytes, 5);
  const full = new Uint8Array(dataFrame.length + trailerFrame.length);
  full.set(dataFrame, 0);
  full.set(trailerFrame, dataFrame.length);
  return full;
}

// -----------------------------------------------------------------------------
// Live / pluggable gRPC-Web RPC calls & same-height dual-source cross-verification
// -----------------------------------------------------------------------------

function normalizeEndpointUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

async function callCompactTxStreamer(
  endpointUrl: string,
  method: 'GetLightdInfo' | 'GetLatestBlock' | 'GetBlock',
  requestPayload: Uint8Array = new Uint8Array(0),
  options: ZeroIndexerQueryOptions = {},
): Promise<Uint8Array> {
  const fetchFn: FetchLike = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 8000;
  const base = endpointUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetchFn(`${base}/cash.z.wallet.sdk.rpc.CompactTxStreamer/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/grpc-web+proto',
        'X-Grpc-Web': '1',
      },
      body: encodeGrpcWebFrame(requestPayload) as unknown as BodyInit,
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} from ${base} (${method})`);
    }
    const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('application/grpc')) {
      throw new Error(`Unexpected Content-Type "${contentType || 'none'}" from ${base} (${method})`);
    }
    const raw = new Uint8Array(await resp.arrayBuffer());
    const decoded = decodeGrpcWebResponse(
      raw,
      resp.headers.get('grpc-status'),
      resp.headers.get('grpc-message'),
    );
    if (decoded.grpcStatus !== 0) {
      throw new Error(
        `gRPC status ${decoded.grpcStatus} (${decoded.grpcMessage || 'unknown'}) from ${base} (${method})`,
      );
    }
    return decoded.message;
  } finally {
    clearTimeout(timer);
  }
}

export async function queryZeroIndexerBlockAtHeight(
  endpointUrl: string,
  height: bigint,
  options: ZeroIndexerQueryOptions = {},
): Promise<CompactBlockSummary> {
  const reqBytes = encodeBlockIdProto(height);
  const blockRaw = await callCompactTxStreamer(endpointUrl, 'GetBlock', reqBytes, options);
  const summary = decodeCompactBlockSummaryProto(blockRaw);
  if (summary.height !== height) {
    throw new Error(
      `GetBlock height mismatch from ${endpointUrl}: requested ${height.toString()}, got ${summary.height.toString()}`,
    );
  }
  return summary;
}

export async function queryZeroIndexerEndpoint(
  endpointUrl: string,
  options: ZeroIndexerQueryOptions = {},
): Promise<ZeroIndexerEndpointResult> {
  const started = Date.now();
  try {
    const [infoRaw, blockRaw] = await Promise.all([
      callCompactTxStreamer(endpointUrl, 'GetLightdInfo', new Uint8Array(0), options),
      callCompactTxStreamer(endpointUrl, 'GetLatestBlock', new Uint8Array(0), options),
    ]);
    const info = decodeLightdInfoProto(infoRaw);
    const latestBlock = decodeBlockIdProto(blockRaw);
    if (!info.consensusBranchId) {
      throw new Error('LightdInfo missing consensusBranchId');
    }
    if (!info.chainName) {
      throw new Error('LightdInfo missing chainName');
    }
    return {
      url: endpointUrl,
      ok: true,
      latencyMs: Math.max(0, Date.now() - started),
      info,
      latestBlock,
    };
  } catch (err) {
    return {
      url: endpointUrl,
      ok: false,
      latencyMs: Math.max(0, Date.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Cross-verifies tip height, NU8 consensus branch ID, chain name, vendor diversity, AND
 * exact same-height block `hash` + `prevHash` via `GetBlock(minHeight)` across multiple
 * distinct Zero-Indexer v0.2.0 endpoints (default: `zero.zec.rocks` + `shield.fastz.cash`).
 *
 * Fails closed on:
 * - Duplicate endpoint URLs inflating quorum (M3)
 * - Quorum shortfall or missing vendor diversity (when minQuorum >= 2)
 * - Consensus branch mismatch, empty branch, or chain name mismatch (L2)
 * - Height drift > maxHeightDrift or internal info.blockHeight vs latestBlock.height mismatch
 * - Any `hash` OR `prevHash` disagreement at `minHeight` (same-height split-view / fork detection, H1)
 */
export async function crossVerifyZeroIndexers(
  endpoints: readonly string[] = ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url),
  options: ZeroIndexerCrossVerifyOptions = {},
): Promise<ZeroIndexerConsensusResult> {
  const minQuorum = options.minQuorum ?? 2;
  const expectedBranchId = (options.expectedBranchId ?? NU8_CONSENSUS_BRANCH_ID)
    .toLowerCase()
    .replace(/^0x/, '');
  const maxHeightDrift = BigInt(options.maxHeightDrift ?? 2);
  const requireVendorDiversity = options.requireVendorDiversity ?? minQuorum >= 2;
  const errors: string[] = [];

  if (!/^[0-9a-f]{8}$/.test(expectedBranchId)) {
    errors.push(`Invalid expectedBranchId "${options.expectedBranchId ?? ''}" (must be 8 hex chars)`);
  }

  // Deduplicate normalized URLs so the same endpoint passed twice cannot satisfy quorum (M3)
  const dedupedEndpoints: string[] = [];
  const seenUrls = new Set<string>();
  for (const rawUrl of endpoints) {
    const norm = normalizeEndpointUrl(rawUrl);
    if (seenUrls.has(norm)) {
      errors.push(`Duplicate Zero-Indexer endpoint ignored: ${rawUrl}`);
      continue;
    }
    seenUrls.add(norm);
    dedupedEndpoints.push(rawUrl);
  }

  if (dedupedEndpoints.length < minQuorum) {
    errors.push(
      `Insufficient distinct endpoints (${dedupedEndpoints.length} < minQuorum ${minQuorum})`,
    );
  }

  const results = await Promise.all(
    dedupedEndpoints.map((url) => queryZeroIndexerEndpoint(url, options)),
  );
  const healthy = results.filter((r) => r.ok && r.info && r.latestBlock);

  if (healthy.length < minQuorum) {
    errors.push(`Zero-Indexer quorum not met (${healthy.length}/${minQuorum} healthy)`);
  }

  const vendors = healthy.map((r) => r.info!.vendor || 'unknown');
  const uniqueVendors = new Set(vendors.map((v) => v.toLowerCase()));
  const vendorDiversity = uniqueVendors.size >= 2;
  if (requireVendorDiversity && minQuorum >= 2 && healthy.length >= 2 && !vendorDiversity) {
    errors.push(
      `Vendor diversity not met: all ${healthy.length} endpoints reported vendor "${vendors[0]}"`,
    );
  }

  if (healthy.length > 0) {
    const branchIds = new Set(healthy.map((r) => r.info!.consensusBranchId.toLowerCase()));
    if (branchIds.size > 1) {
      errors.push(`Consensus branch mismatch across indexers: ${Array.from(branchIds).join(', ')}`);
    }
    for (const r of healthy) {
      if (r.info!.consensusBranchId.toLowerCase() !== expectedBranchId) {
        errors.push(
          `Endpoint ${r.url} reported branch 0x${r.info!.consensusBranchId} (expected 0x${expectedBranchId})`,
        );
      }
      // Internal self-consistency check: LightdInfo.blockHeight vs GetLatestBlock.height (L2)
      if (r.info!.blockHeight > 0n) {
        const selfDiff =
          r.info!.blockHeight > r.latestBlock!.height
            ? r.info!.blockHeight - r.latestBlock!.height
            : r.latestBlock!.height - r.info!.blockHeight;
        if (selfDiff > maxHeightDrift) {
          errors.push(
            `Endpoint ${r.url} self-inconsistent heights: LightdInfo=${r.info!.blockHeight.toString()} vs LatestBlock=${r.latestBlock!.height.toString()}`,
          );
        }
      }
    }

    const chainNames = new Set(healthy.map((r) => r.info!.chainName.toLowerCase()));
    if (chainNames.size > 1) {
      errors.push(`Chain name mismatch across indexers: ${Array.from(chainNames).join(', ')}`);
    }
    if (options.expectedChainName) {
      const expChain = options.expectedChainName.toLowerCase();
      for (const r of healthy) {
        if (r.info!.chainName.toLowerCase() !== expChain) {
          errors.push(`Endpoint ${r.url} reported chain "${r.info!.chainName}" (expected "${expChain}")`);
        }
      }
    }

    let minHeight = healthy[0]!.latestBlock!.height;
    let maxHeight = healthy[0]!.latestBlock!.height;
    for (const r of healthy) {
      const h = r.latestBlock!.height;
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }

    const spread = maxHeight - minHeight;
    if (spread > maxHeightDrift) {
      errors.push(
        `Height drift ${spread.toString()} exceeds maxHeightDrift ${maxHeightDrift.toString()} (min=${minHeight.toString()}, max=${maxHeight.toString()})`,
      );
    }

    // H1: Fetch GetBlock(minHeight) from EVERY healthy endpoint so we compare exact same-height
    // hash AND prevHash across ALL sources — defeating 1-2 block offset split-view forks!
    let commonDisplayHash: string | undefined;
    let commonDisplayPrevHash: string | undefined;

    if (healthy.length >= 2) {
      const blockChecks = await Promise.all(
        healthy.map(async (r) => {
          try {
            const blk = await queryZeroIndexerBlockAtHeight(r.url, minHeight, options);
            r.commonBlock = blk;
            return { r, blk, err: null as string | null };
          } catch (e) {
            return { r, blk: null as CompactBlockSummary | null, err: e instanceof Error ? e.message : String(e) };
          }
        }),
      );

      let refUrl: string | undefined;
      for (const item of blockChecks) {
        if (!item.blk) {
          errors.push(`GetBlock(${minHeight.toString()}) failed on ${item.r.url}: ${item.err}`);
          continue;
        }
        // If endpoint tip was at minHeight, verify GetBlock(minHeight) hash also matches its own GetLatestBlock hash
        if (
          item.r.latestBlock!.height === minHeight &&
          item.blk.displayHashHex !== item.r.latestBlock!.displayHashHex
        ) {
          errors.push(
            `BLOCK_HASH_CONFLICT (self-inconsistent) on ${item.r.url} at height ${minHeight.toString()}`,
          );
        }
        if (commonDisplayHash === undefined) {
          commonDisplayHash = item.blk.displayHashHex;
          commonDisplayPrevHash = item.blk.displayPrevHashHex;
          refUrl = item.r.url;
        } else {
          if (item.blk.displayHashHex !== commonDisplayHash) {
            errors.push(
              `BLOCK_HASH_CONFLICT at common height ${minHeight.toString()}: ${refUrl} (${commonDisplayHash.slice(0, 16)}...) != ${item.r.url} (${item.blk.displayHashHex.slice(0, 16)}...)`,
            );
          }
          if (item.blk.displayPrevHashHex !== commonDisplayPrevHash) {
            errors.push(
              `PREV_HASH_CONFLICT at common height ${minHeight.toString()}: ${refUrl} (${commonDisplayPrevHash!.slice(0, 16)}...) != ${item.r.url} (${item.blk.displayPrevHashHex.slice(0, 16)}...)`,
            );
          }
        }
      }
    } else {
      commonDisplayHash = healthy[0]!.latestBlock!.displayHashHex;
    }

    return {
      ok: errors.length === 0,
      checkedAtIso: new Date().toISOString(),
      quorumSize: minQuorum,
      healthyCount: healthy.length,
      consensusHeight: minHeight,
      ...(commonDisplayHash ? { consensusDisplayHash: commonDisplayHash } : {}),
      ...(commonDisplayPrevHash ? { consensusDisplayPrevHash: commonDisplayPrevHash } : {}),
      consensusBranchId: healthy[0]!.info!.consensusBranchId,
      chainName: healthy[0]!.info!.chainName,
      vendorDiversity,
      vendors,
      heightSpread: spread,
      results,
      errors,
    };
  }

  return {
    ok: false,
    checkedAtIso: new Date().toISOString(),
    quorumSize: minQuorum,
    healthyCount: 0,
    vendorDiversity: false,
    vendors: [],
    results,
    errors,
  };
}
