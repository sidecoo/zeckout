import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  bytesToHex,
  decodeZip316,
  encodeZip316,
  extractOrchardOnlyReceiver43,
  inspectUnifiedAddress,
  ORCHARD_TYPECODE,
  P2PKH_TYPECODE,
  P2SH_TYPECODE,
  SAPLING_TYPECODE,
  stripToOrchardOnlyUa,
  stripTransparentReceivers,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rawFixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'zip316-unified-address-vectors.json'), 'utf8'),
) as unknown[];

// Official Zcash ZIP 316 test vector schema:
// [p2pkh_bytes, p2sh_bytes, sapling_raw_addr, orchard_raw_addr, unknown_typecode, unknown_bytes, unified_addr, root_seed, account, diversifier_index]
type OfficialZip316Row = [
  string | null,
  string | null,
  string | null,
  string | null,
  number | null,
  string | null,
  string,
  string,
  number,
  number,
];

const OFFICIAL_VECTORS = rawFixture.slice(2) as OfficialZip316Row[];

describe('ZIP 316 official 60/60 test vectors & transparent receiver stripping', () => {
  it('loads exactly 60 official Zcash ZIP 316 Unified Address test vectors', () => {
    expect(OFFICIAL_VECTORS).toHaveLength(60);
  });

  it('decodes, re-encodes, and strips transparent receivers across all 60/60 official vectors', () => {
    let transparentCount = 0;
    let orchardCount = 0;
    let saplingOnlyCount = 0;

    for (let idx = 0; idx < OFFICIAL_VECTORS.length; idx++) {
      const [
        p2pkhHex,
        p2shHex,
        saplingHex,
        orchardHex,
        unknownTypecode,
        unknownHex,
        unifiedAddr,
      ] = OFFICIAL_VECTORS[idx]!;

      // 1. Decode and verify every receiver matches the official vector byte-for-byte
      const info = inspectUnifiedAddress(unifiedAddr);
      expect(info.hrp, `vector #${idx}`).toBe('u');
      expect(info.hasP2pkh, `vector #${idx}`).toBe(p2pkhHex !== null);
      expect(info.hasP2sh, `vector #${idx}`).toBe(p2shHex !== null);
      expect(info.hasSapling, `vector #${idx}`).toBe(saplingHex !== null);
      expect(info.hasOrchard, `vector #${idx}`).toBe(orchardHex !== null);

      const byType = new Map(info.items.map((item) => [item.typecode, bytesToHex(item.data).slice(2)]));
      if (p2pkhHex !== null) expect(byType.get(P2PKH_TYPECODE)).toBe(p2pkhHex);
      if (p2shHex !== null) expect(byType.get(P2SH_TYPECODE)).toBe(p2shHex);
      if (saplingHex !== null) expect(byType.get(SAPLING_TYPECODE)).toBe(saplingHex);
      if (orchardHex !== null) expect(byType.get(ORCHARD_TYPECODE)).toBe(orchardHex);
      if (unknownTypecode !== null && unknownHex !== null) {
        expect(byType.get(unknownTypecode)).toBe(unknownHex);
      }

      // 2. Round-trip re-encode matches official unified_addr identically
      expect(encodeZip316(info.hrp, info.items), `round-trip #${idx}`).toBe(unifiedAddr);

      // 3. stripTransparentReceivers() removes 0x00/0x01 and preserves all shielded receivers
      const stripped = stripTransparentReceivers(unifiedAddr, { expectedNetwork: 'mainnet' });
      const reDecoded = decodeZip316(stripped.address);
      expect(reDecoded.hrp).toBe('u');
      expect(reDecoded.items.some((i) => i.typecode === P2PKH_TYPECODE || i.typecode === P2SH_TYPECODE)).toBe(false);

      if (p2pkhHex !== null || p2shHex !== null) {
        transparentCount++;
        expect(stripped.hadTransparent).toBe(true);
        expect(stripped.strippedTypecodes.length).toBeGreaterThan(0);
        expect(stripped.address).not.toBe(unifiedAddr);
      } else {
        expect(stripped.hadTransparent).toBe(false);
        expect(stripped.strippedTypecodes).toEqual([]);
        expect(stripped.address).toBe(unifiedAddr);
      }

      // Verify preserved shielded payload bytes are bit-for-bit identical
      const keptByType = new Map(reDecoded.items.map((i) => [i.typecode, bytesToHex(i.data).slice(2)]));
      if (saplingHex !== null) expect(keptByType.get(SAPLING_TYPECODE)).toBe(saplingHex);
      if (orchardHex !== null) {
        expect(keptByType.get(ORCHARD_TYPECODE)).toBe(orchardHex);
        expect(bytesToHex(stripped.orchardReceiver43!).slice(2)).toBe(orchardHex);
      }

      // 4. stripToOrchardOnlyUa() yields a strict Zeckout SPEC G11 Orchard-only UA when Orchard is present
      if (orchardHex !== null) {
        orchardCount++;
        const orchardOnly = stripToOrchardOnlyUa(unifiedAddr, 'mainnet');
        expect(orchardOnly.isOrchardOnly).toBe(true);
        expect(orchardOnly.keptTypecodes).toEqual([ORCHARD_TYPECODE]);
        const extracted = extractOrchardOnlyReceiver43(orchardOnly.address, 'mainnet');
        expect(bytesToHex(extracted).slice(2)).toBe(orchardHex);
      } else {
        saplingOnlyCount++;
        expect(() => stripToOrchardOnlyUa(unifiedAddr, 'mainnet')).toThrow(/no Orchard/i);
      }
    }

    expect(transparentCount).toBe(36);
    expect(orchardCount).toBe(48);
    expect(saplingOnlyCount).toBe(12);
  });

  it('strips P2SH (0x01) transparent receivers on testnet UAs and rejects transparent-only or P2PKH+P2SH UAs', () => {
    const p2sh20 = new Uint8Array(20).fill(0x55);
    const p2pkh20 = new Uint8Array(20).fill(0x11);
    const orchard43 = Uint8Array.from(
      Buffer.from(OFFICIAL_VECTORS.find((v) => v[3] !== null)![3]!, 'hex'),
    );

    // Testnet P2SH + Orchard -> strips 0x01 cleanly
    const mixedTestnet = encodeZip316('utest', [
      { typecode: P2SH_TYPECODE, data: p2sh20 },
      { typecode: ORCHARD_TYPECODE, data: orchard43 },
    ]);
    const res = stripTransparentReceivers(mixedTestnet, { expectedNetwork: 'testnet' });
    expect(res.hadTransparent).toBe(true);
    expect(res.strippedTypecodes).toEqual([P2SH_TYPECODE]);
    expect(res.isOrchardOnly).toBe(true);
    expect(bytesToHex(extractOrchardOnlyReceiver43(res.address, 'testnet'))).toBe(bytesToHex(orchard43));

    // Rejects network mismatch
    expect(() => stripTransparentReceivers(mixedTestnet, { expectedNetwork: 'mainnet' })).toThrow(
      /network mismatch/i,
    );

    // Rejects simultaneous P2PKH + P2SH per ZIP 316
    const illegalBoth = encodeZip316('utest', [
      { typecode: P2PKH_TYPECODE, data: p2pkh20 },
      { typecode: P2SH_TYPECODE, data: p2sh20 },
      { typecode: ORCHARD_TYPECODE, data: orchard43 },
    ]);
    expect(() => stripTransparentReceivers(illegalBoth)).toThrow(/both P2PKH.*P2SH/i);

    // Rejects UA with transparent + unknown only (no known shielded receiver)
    const unknownOnlyWithTransparent = encodeZip316('utest', [
      { typecode: P2PKH_TYPECODE, data: p2pkh20 },
      { typecode: 0xfe, data: new Uint8Array(32).fill(0xaa) },
    ]);
    expect(() => stripTransparentReceivers(unknownOnlyWithTransparent)).toThrow(/no known shielded receiver/i);
  });
});
