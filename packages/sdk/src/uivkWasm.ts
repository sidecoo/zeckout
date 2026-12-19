import type { UivkReceiverDeriver, ZcashNetwork } from './types.js';
import { extractOrchardIvk64, ORCHARD_IVK_LENGTH, ORCHARD_RAW_RECEIVER_LENGTH } from './zip316.js';
import { UIVK_WASM_BASE64 } from './uivkWasmBytes.js';

interface UivkWasmExports {
  memory: WebAssembly.Memory;
  ivk_ptr: () => number;
  div_ptr: () => number;
  out_ptr: () => number;
  derive_orchard_receiver43: () => number;
}

let cachedExportsPromise: Promise<UivkWasmExports> | null = null;

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function loadUivkWasm(): Promise<UivkWasmExports> {
  if (!cachedExportsPromise) {
    cachedExportsPromise = (async () => {
      const bytes = decodeBase64ToBytes(UIVK_WASM_BASE64);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const { instance } = await WebAssembly.instantiate(copy.buffer, {});
      return instance.exports as unknown as UivkWasmExports;
    })();
  }
  return cachedExportsPromise;
}

/**
 * Derives a canonical 43-byte Orchard raw receiver (`d[11] || pk_d[32]`) on the Pallas curve
 * from a 64-byte raw Orchard incoming viewing key (`dk[32] || ivk[32]`) and 11-byte diversifier,
 * powered by the bundled `orchard 0.17` Rust/WASM module (zero external CDN or network fetch).
 */
export async function deriveOrchardReceiver43FromIvk64(
  ivk64: Uint8Array,
  diversifier11: Uint8Array,
): Promise<Uint8Array> {
  if (ivk64.length !== ORCHARD_IVK_LENGTH) {
    throw new Error(`Expected ${ORCHARD_IVK_LENGTH}-byte Orchard IVK, got ${ivk64.length}`);
  }
  if (diversifier11.length !== 11) {
    throw new Error(`Expected 11-byte Orchard diversifier, got ${diversifier11.length}`);
  }

  const wasm = await loadUivkWasm();
  const ivkPtr = wasm.ivk_ptr();
  const divPtr = wasm.div_ptr();
  const outPtr = wasm.out_ptr();

  const mem = new Uint8Array(wasm.memory.buffer);
  mem.set(ivk64, ivkPtr);
  mem.set(diversifier11, divPtr);

  let ok = 0;
  try {
    ok = wasm.derive_orchard_receiver43();
  } finally {
    // Always zero IVK buffer even if WASM traps; re-acquire view in case linear memory grew.
    new Uint8Array(wasm.memory.buffer).fill(0, ivkPtr, ivkPtr + ORCHARD_IVK_LENGTH);
  }
  if (ok !== 1) {
    throw new Error('Orchard WASM rejected incoming viewing key (non-canonical scalar or invalid key)');
  }

  return new Uint8Array(wasm.memory.buffer.slice(outPtr, outPtr + ORCHARD_RAW_RECEIVER_LENGTH));
}

/**
 * Production cryptographic `UivkReceiverDeriver` backed by the bundled `orchard 0.17` Rust/WASM module.
 * Performs real Pallas-curve derivation `pk_d = [ivk] * DiversifyHash(d)` directly in browser or Node.
 */
export function createWasmUivkDeriver(): UivkReceiverDeriver {
  return {
    async deriveOrchardReceiver43(
      uivk: string,
      expectedNetwork: ZcashNetwork,
      diversifier11: Uint8Array,
    ): Promise<Uint8Array> {
      const ivk64 = extractOrchardIvk64(uivk, expectedNetwork);
      return deriveOrchardReceiver43FromIvk64(ivk64, diversifier11);
    },
  };
}
