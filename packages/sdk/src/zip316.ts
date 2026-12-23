import { blake2b } from '@noble/hashes/blake2b';
import type { ZcashNetwork } from './types.js';

/**
 * Pure TypeScript ZIP 316 implementation:
 * - BIP 350 Bech32m encoding/decoding
 * - ZIP 316 F4Jumble & F4JumbleInv (BLAKE2b-based 4-round Feistel)
 * - CompactSize TLV item parsing & serialization
 * - Unified Address (`u1...` / `utest1...`) Orchard-only enforcement (SPEC G11)
 * - Unified Incoming Viewing Key (`uivk1...` / `uivktest1...`) Orchard IVK validation (SPEC G02)
 */

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M_CONST = 0x2bc830a3;
const BECH32_REV: Record<string, number> = Object.fromEntries(
  Array.from(BECH32_CHARSET).map((c, i) => [c, i]),
);

export const P2PKH_TYPECODE = 0x00;
export const P2SH_TYPECODE = 0x01;
export const SAPLING_TYPECODE = 0x02;
export const ORCHARD_TYPECODE = 0x03;
export const TRANSPARENT_TYPECODES: readonly number[] = [P2PKH_TYPECODE, P2SH_TYPECODE];
export const ORCHARD_RAW_RECEIVER_LENGTH = 43;
export const ORCHARD_IVK_LENGTH = 64; // dk (32) || ivk (32)

export const UA_HRP: Record<ZcashNetwork, string> = {
  mainnet: 'u',
  testnet: 'utest',
};

const VALID_UA_HRPS = new Set(['u', 'utest', 'uregtest']);

export const UIVK_HRP: Record<ZcashNetwork, string> = {
  mainnet: 'uivk',
  testnet: 'uivktest',
};

export interface Zip316Item {
  typecode: number;
  data: Uint8Array;
}

export interface DecodedZip316 {
  hrp: string;
  items: Zip316Item[];
}

// -----------------------------------------------------------------------------
// BIP 350 Bech32m (arbitrary length — ZIP 316 lifts the 90-char BIP 173 cap)
// -----------------------------------------------------------------------------

function polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) {
        chk ^= GEN[i]!;
      }
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function convertBits(data: Uint8Array | number[], fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    if (value < 0 || value >>> fromBits !== 0) {
      throw new Error('Invalid value during bit conversion');
    }
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    throw new Error('Invalid non-zero Bech32m padding bits');
  }
  return ret;
}

export function encodeBech32m(hrp: string, data: Uint8Array): string {
  const lowerHrp = hrp.toLowerCase();
  const words = convertBits(data, 8, 5, true);
  const values = hrpExpand(lowerHrp).concat(words, [0, 0, 0, 0, 0, 0]);
  const mod = polymod(values) ^ BECH32M_CONST;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) {
    checksum.push((mod >>> (5 * (5 - i))) & 31);
  }
  return (
    lowerHrp +
    '1' +
    words
      .concat(checksum)
      .map((w) => BECH32_CHARSET[w])
      .join('')
  );
}

export function decodeBech32m(encoded: string): { hrp: string; data: Uint8Array } {
  if (encoded.length < 8) throw new Error('Bech32m string too short');
  const hasLower = /[a-z]/.test(encoded);
  const hasUpper = /[A-Z]/.test(encoded);
  if (hasLower && hasUpper) throw new Error('Mixed case in Bech32m string');
  const lower = encoded.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) throw new Error('Invalid Bech32m separator position');
  const hrp = lower.slice(0, sep);
  const dataPart = lower.slice(sep + 1);
  const words: number[] = [];
  for (let i = 0; i < dataPart.length; i++) {
    const ch = dataPart[i]!;
    const v = BECH32_REV[ch];
    if (v === undefined) throw new Error(`Invalid Bech32m character: ${ch}`);
    words.push(v);
  }
  if (polymod(hrpExpand(hrp).concat(words)) !== BECH32M_CONST) {
    throw new Error('Invalid Bech32m checksum');
  }
  const payloadWords = words.slice(0, -6);
  const bytes = Uint8Array.from(convertBits(payloadWords, 5, 8, false));
  return { hrp, data: bytes };
}

// -----------------------------------------------------------------------------
// ZIP 316 F4Jumble (4-round Feistel over BLAKE2b)
// -----------------------------------------------------------------------------

const F4_MIN_LEN = 48;
const F4_MAX_LEN = 4_194_368;
const H_PREFIX = new TextEncoder().encode('UA_F4Jumble_H'); // 13 bytes
const G_PREFIX = new TextEncoder().encode('UA_F4Jumble_G'); // 13 bytes

function hRound(i: 0 | 1, left: Uint8Array, right: Uint8Array): void {
  const pers = new Uint8Array(16);
  pers.set(H_PREFIX, 0);
  pers[13] = i;
  pers[14] = 0;
  pers[15] = 0;
  const digest = blake2b(right, { dkLen: left.length, personalization: pers });
  for (let k = 0; k < left.length; k++) {
    left[k] = (left[k] ?? 0) ^ (digest[k] ?? 0);
  }
}

function gRound(i: 0 | 1, left: Uint8Array, right: Uint8Array): void {
  const chunks = Math.ceil(right.length / 64);
  for (let j = 0; j < chunks; j++) {
    const pers = new Uint8Array(16);
    pers.set(G_PREFIX, 0);
    pers[13] = i;
    pers[14] = j & 0xff;
    pers[15] = (j >>> 8) & 0xff;
    const digest = blake2b(left, { dkLen: 64, personalization: pers });
    const start = j * 64;
    const end = Math.min(start + 64, right.length);
    for (let k = start; k < end; k++) {
      right[k] = (right[k] ?? 0) ^ (digest[k - start] ?? 0);
    }
  }
}

export function f4Jumble(message: Uint8Array): Uint8Array {
  if (message.length < F4_MIN_LEN || message.length > F4_MAX_LEN) {
    throw new Error(`F4Jumble input length out of bounds [${F4_MIN_LEN}, ${F4_MAX_LEN}]: ${message.length}`);
  }
  const out = new Uint8Array(message);
  const lL = Math.min(64, Math.floor(out.length / 2));
  const left = out.subarray(0, lL);
  const right = out.subarray(lL);
  gRound(0, left, right);
  hRound(0, left, right);
  gRound(1, left, right);
  hRound(1, left, right);
  return out;
}

export function f4JumbleInv(jumbled: Uint8Array): Uint8Array {
  if (jumbled.length < F4_MIN_LEN || jumbled.length > F4_MAX_LEN) {
    throw new Error(`F4JumbleInv input length out of bounds [${F4_MIN_LEN}, ${F4_MAX_LEN}]: ${jumbled.length}`);
  }
  const out = new Uint8Array(jumbled);
  const lL = Math.min(64, Math.floor(out.length / 2));
  const left = out.subarray(0, lL);
  const right = out.subarray(lL);
  hRound(1, left, right);
  gRound(1, left, right);
  hRound(0, left, right);
  gRound(0, left, right);
  return out;
}

// -----------------------------------------------------------------------------
// CompactSize + ZIP 316 TLV framing
// -----------------------------------------------------------------------------

function writeCompactSize(n: number, out: number[]): void {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) {
    throw new Error(`CompactSize out of range: ${n}`);
  }
  if (n < 253) {
    out.push(n);
  } else if (n <= 0xffff) {
    out.push(253, n & 0xff, (n >>> 8) & 0xff);
  } else {
    out.push(254, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  }
}

function readCompactSize(buf: Uint8Array, offset: number): { value: number; next: number } {
  if (offset >= buf.length) throw new Error('Unexpected EOF reading CompactSize');
  const first = buf[offset]!;
  if (first < 253) return { value: first, next: offset + 1 };
  if (first === 253) {
    if (offset + 3 > buf.length) throw new Error('Truncated CompactSize (253)');
    const val = buf[offset + 1]! | (buf[offset + 2]! << 8);
    if (val < 253) throw new Error('Non-canonical CompactSize (253)');
    return { value: val, next: offset + 3 };
  }
  if (first === 254) {
    if (offset + 5 > buf.length) throw new Error('Truncated CompactSize (254)');
    const val =
      (buf[offset + 1]! | (buf[offset + 2]! << 8) | (buf[offset + 3]! << 16) | (buf[offset + 4]! << 24)) >>> 0;
    if (val <= 0xffff) throw new Error('Non-canonical CompactSize (254)');
    return { value: val, next: offset + 5 };
  }
  throw new Error('64-bit CompactSize unsupported in ZIP 316 TLV');
}

function buildHrpPadding(hrp: string): Uint8Array {
  const hrpBytes = new TextEncoder().encode(hrp);
  if (hrpBytes.length > 16) throw new Error(`ZIP 316 HRP too long: ${hrp}`);
  const pad = new Uint8Array(16);
  pad.set(hrpBytes, 0);
  return pad;
}

export function encodeZip316(hrp: string, items: readonly Zip316Item[]): string {
  if (items.length === 0) throw new Error('ZIP 316 container must have at least one item');
  const sorted = [...items].sort((a, b) => a.typecode - b.typecode);
  const raw: number[] = [];
  const seen = new Set<number>();
  for (const item of sorted) {
    if (seen.has(item.typecode)) throw new Error(`Duplicate ZIP 316 typecode: ${item.typecode}`);
    seen.add(item.typecode);
    writeCompactSize(item.typecode, raw);
    writeCompactSize(item.data.length, raw);
    for (const b of item.data) raw.push(b);
  }
  const pad = buildHrpPadding(hrp);
  for (const b of pad) raw.push(b);
  const jumbled = f4Jumble(Uint8Array.from(raw));
  return encodeBech32m(hrp, jumbled);
}

export function decodeZip316(encoded: string): DecodedZip316 {
  const { hrp, data } = decodeBech32m(encoded);
  const raw = f4JumbleInv(data);
  if (raw.length < 16) throw new Error('ZIP 316 payload shorter than 16-byte padding');

  const expectedPad = buildHrpPadding(hrp);
  const actualPad = raw.subarray(raw.length - 16);
  for (let i = 0; i < 16; i++) {
    if (actualPad[i] !== expectedPad[i]) {
      throw new Error('ZIP 316 trailing HRP padding mismatch');
    }
  }

  const body = raw.subarray(0, raw.length - 16);
  const items: Zip316Item[] = [];
  const seen = new Set<number>();
  let prevTypecode: number | null = null;
  let offset = 0;
  while (offset < body.length) {
    const tc = readCompactSize(body, offset);
    if (prevTypecode !== null && tc.value <= prevTypecode) {
      throw new Error(`ZIP 316 typecodes must be strictly ascending (got ${tc.value} after ${prevTypecode})`);
    }
    prevTypecode = tc.value;
    const len = readCompactSize(body, tc.next);
    const end = len.next + len.value;
    if (end > body.length) throw new Error('ZIP 316 item length exceeds container');
    if (seen.has(tc.value)) throw new Error(`Duplicate ZIP 316 typecode: ${tc.value}`);
    seen.add(tc.value);
    items.push({ typecode: tc.value, data: body.slice(len.next, end) });
    offset = end;
  }
  if (items.length === 0) throw new Error('ZIP 316 container has zero items');
  return { hrp, items };
}

// -----------------------------------------------------------------------------
// Unified Address (UA) & Unified Incoming Viewing Key (UIVK) helpers
// -----------------------------------------------------------------------------

export function encodeOrchardOnlyUa(network: ZcashNetwork, receiver43: Uint8Array): string {
  if (receiver43.length !== ORCHARD_RAW_RECEIVER_LENGTH) {
    throw new Error(`Orchard receiver must be ${ORCHARD_RAW_RECEIVER_LENGTH} bytes`);
  }
  return encodeZip316(UA_HRP[network], [{ typecode: ORCHARD_TYPECODE, data: receiver43 }]);
}

/**
 * Decodes a Zcash Unified Address and strictly enforces SPEC G11:
 * - HRP matches expected network (`utest` for testnet, `u` for mainnet)
 * - Contains ONLY a single Orchard receiver (typecode 0x03, 43 bytes) — no transparent or Sapling receivers.
 */
export function extractOrchardOnlyReceiver43(ua: string, expectedNetwork: ZcashNetwork): Uint8Array {
  const decoded = decodeZip316(ua);
  const expectedHrp = UA_HRP[expectedNetwork];
  if (decoded.hrp !== expectedHrp) {
    throw new Error(`UA network mismatch: expected HRP "${expectedHrp}", got "${decoded.hrp}"`);
  }
  if (decoded.items.length !== 1) {
    throw new Error(
      `UA must be Orchard-only per SPEC G11 (found ${decoded.items.length} receivers; typecodes: ${decoded.items
        .map((i) => i.typecode)
        .join(',')})`,
    );
  }
  const item = decoded.items[0]!;
  if (item.typecode !== ORCHARD_TYPECODE) {
    throw new Error(`UA receiver is not Orchard (typecode 0x${item.typecode.toString(16)})`);
  }
  if (item.data.length !== ORCHARD_RAW_RECEIVER_LENGTH) {
    throw new Error(`Invalid Orchard receiver length: expected 43, got ${item.data.length}`);
  }
  return item.data;
}

export interface UnifiedAddressInspection {
  hrp: string;
  network: ZcashNetwork | 'regtest';
  items: Zip316Item[];
  typecodes: number[];
  hasP2pkh: boolean;
  hasP2sh: boolean;
  hasTransparent: boolean;
  hasSapling: boolean;
  hasOrchard: boolean;
  hasUnknown: boolean;
  isOrchardOnly: boolean;
}

export interface StripTransparentOptions {
  /** Optional network assertion ('mainnet' -> 'u', 'testnet' -> 'utest'). */
  expectedNetwork?: ZcashNetwork;
  /**
   * When true, strips transparent (0x00/0x01), Sapling (0x02), and unknown receivers,
   * returning a strict Zeckout SPEC G11 Orchard-only (0x03) Unified Address.
   * When false (default), strips only transparent receivers (0x00 P2PKH and 0x01 P2SH),
   * preserving all shielded/forward-compatible receivers per ZIP 316.
   */
  orchardOnly?: boolean;
}

export interface StrippedUnifiedAddressResult {
  /** Re-encoded ZIP 316 Unified Address guaranteed to contain zero transparent receivers. */
  address: string;
  originalAddress: string;
  hrp: string;
  hadTransparent: boolean;
  strippedTypecodes: number[];
  keptTypecodes: number[];
  isOrchardOnly: boolean;
  orchardReceiver43?: Uint8Array;
}

/**
 * Decodes and inspects any valid ZIP 316 Unified Address (`u1...`, `utest1...`, `uregtest1...`),
 * enforcing ZIP 316 receiver validity rules (no simultaneous P2PKH + P2SH, canonical lengths).
 */
export function inspectUnifiedAddress(ua: string): UnifiedAddressInspection {
  const decoded = decodeZip316(ua);
  if (!VALID_UA_HRPS.has(decoded.hrp)) {
    throw new Error(`Invalid Unified Address HRP: "${decoded.hrp}"`);
  }

  let hasP2pkh = false;
  let hasP2sh = false;
  let hasSapling = false;
  let hasOrchard = false;
  let hasUnknown = false;

  for (const item of decoded.items) {
    if (item.typecode === P2PKH_TYPECODE) {
      if (item.data.length !== 20) throw new Error(`Invalid P2PKH receiver length: ${item.data.length}`);
      hasP2pkh = true;
    } else if (item.typecode === P2SH_TYPECODE) {
      if (item.data.length !== 20) throw new Error(`Invalid P2SH receiver length: ${item.data.length}`);
      hasP2sh = true;
    } else if (item.typecode === SAPLING_TYPECODE) {
      if (item.data.length !== 43) throw new Error(`Invalid Sapling receiver length: ${item.data.length}`);
      hasSapling = true;
    } else if (item.typecode === ORCHARD_TYPECODE) {
      if (item.data.length !== ORCHARD_RAW_RECEIVER_LENGTH) {
        throw new Error(`Invalid Orchard receiver length: ${item.data.length}`);
      }
      hasOrchard = true;
    } else {
      hasUnknown = true;
    }
  }

  // ZIP 316: a Unified Address MUST NOT contain both P2PKH and P2SH receivers.
  if (hasP2pkh && hasP2sh) {
    throw new Error('ZIP 316 violation: Unified Address contains both P2PKH (0x00) and P2SH (0x01) receivers');
  }

  const network: ZcashNetwork | 'regtest' =
    decoded.hrp === 'u' ? 'mainnet' : decoded.hrp === 'utest' ? 'testnet' : 'regtest';
  const typecodes = decoded.items.map((i) => i.typecode);
  const hasTransparent = hasP2pkh || hasP2sh;

  return {
    hrp: decoded.hrp,
    network,
    items: decoded.items,
    typecodes,
    hasP2pkh,
    hasP2sh,
    hasTransparent,
    hasSapling,
    hasOrchard,
    hasUnknown,
    isOrchardOnly: decoded.items.length === 1 && hasOrchard,
  };
}

/**
 * Strips transparent receivers (P2PKH `0x00` and P2SH `0x01`) from a Zcash ZIP 316 Unified Address
 * and re-encodes a canonical shielded Unified Address. Fails closed if no shielded receiver remains.
 *
 * Pass `{ orchardOnly: true }` (or call `stripToOrchardOnlyUa`) to enforce Zeckout SPEC G11
 * Orchard-only (typecode `0x03`) receivers.
 */
export function stripTransparentReceivers(
  ua: string,
  options: StripTransparentOptions = {},
): StrippedUnifiedAddressResult {
  const info = inspectUnifiedAddress(ua);
  if (options.expectedNetwork) {
    const expectedHrp = UA_HRP[options.expectedNetwork];
    if (info.hrp !== expectedHrp) {
      throw new Error(`UA network mismatch: expected HRP "${expectedHrp}", got "${info.hrp}"`);
    }
  }

  const orchardOnly = Boolean(options.orchardOnly);
  const kept: Zip316Item[] = [];
  const strippedTypecodes: number[] = [];

  for (const item of info.items) {
    const isTransparent = item.typecode === P2PKH_TYPECODE || item.typecode === P2SH_TYPECODE;
    if (isTransparent || (orchardOnly && item.typecode !== ORCHARD_TYPECODE)) {
      strippedTypecodes.push(item.typecode);
    } else {
      kept.push(item);
    }
  }

  if (kept.length === 0) {
    throw new Error(
      orchardOnly
        ? 'Cannot strip to Orchard-only UA: address contains no Orchard (0x03) receiver'
        : 'Cannot strip transparent receivers: address contains no shielded receivers',
    );
  }

  // ZIP 316 requires at least one known shielded receiver (Sapling or Orchard) after stripping transparent items
  const hasKnownShielded = kept.some(
    (item) => item.typecode === ORCHARD_TYPECODE || item.typecode === SAPLING_TYPECODE,
  );
  if (!hasKnownShielded) {
    throw new Error('Cannot strip transparent receivers: no known shielded receiver (Orchard/Sapling) remains');
  }

  const address = encodeZip316(info.hrp, kept);
  const orchardItem = kept.find((item) => item.typecode === ORCHARD_TYPECODE);

  return {
    address,
    originalAddress: ua,
    hrp: info.hrp,
    hadTransparent: info.hasTransparent,
    strippedTypecodes,
    keptTypecodes: kept.map((i) => i.typecode),
    isOrchardOnly: kept.length === 1 && kept[0]!.typecode === ORCHARD_TYPECODE,
    ...(orchardItem ? { orchardReceiver43: orchardItem.data } : {}),
  };
}

/**
 * Strips any transparent (`0x00`/`0x01`), Sapling (`0x02`), or unknown receivers from a ZIP 316
 * Unified Address to produce a strict Zeckout SPEC G11 Orchard-only Unified Address.
 */
export function stripToOrchardOnlyUa(
  ua: string,
  expectedNetwork?: ZcashNetwork,
): StrippedUnifiedAddressResult {
  return stripTransparentReceivers(ua, {
    orchardOnly: true,
    ...(expectedNetwork ? { expectedNetwork } : {}),
  });
}

export function encodeOrchardOnlyUivk(network: ZcashNetwork, orchardIvk64: Uint8Array): string {
  if (orchardIvk64.length !== ORCHARD_IVK_LENGTH) {
    throw new Error(`Orchard IVK must be ${ORCHARD_IVK_LENGTH} bytes`);
  }
  return encodeZip316(UIVK_HRP[network], [{ typecode: ORCHARD_TYPECODE, data: orchardIvk64 }]);
}

/**
 * Decodes a Zcash Unified Incoming Viewing Key (ZIP 316) and validates that it carries
 * a valid 64-byte Orchard IVK item for the expected network.
 */
export function extractOrchardIvk64(uivk: string, expectedNetwork: ZcashNetwork): Uint8Array {
  const decoded = decodeZip316(uivk);
  const expectedHrp = UIVK_HRP[expectedNetwork];
  if (decoded.hrp !== expectedHrp) {
    throw new Error(`UIVK network mismatch: expected HRP "${expectedHrp}", got "${decoded.hrp}"`);
  }
  if (decoded.items.length !== 1) {
    throw new Error(
      `UIVK must be Orchard-only per SPEC §3 (found ${decoded.items.length} items; typecodes: ${decoded.items
        .map((i) => i.typecode)
        .join(',')})`,
    );
  }
  const orchard = decoded.items[0]!;
  if (orchard.typecode !== ORCHARD_TYPECODE) {
    throw new Error(`UIVK item is not Orchard IVK (typecode 0x${orchard.typecode.toString(16)})`);
  }
  if (orchard.data.length !== ORCHARD_IVK_LENGTH) {
    throw new Error(`Invalid Orchard IVK length: expected 64, got ${orchard.data.length}`);
  }
  return orchard.data;
}
