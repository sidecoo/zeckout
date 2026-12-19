import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  computeMaskedAmount,
  parsePaymentMemo,
  type Bytes32,
  type Hex,
} from '@zeckout/sdk';
import type { CompactBlockHit, DecryptedNote, TxBindingVerifier, WatchedOrder } from './types.js';

const execFileAsync = promisify(execFile);
const BYTES32_HEX_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;

/**
 * Public journal fields returned by `seam verify-witness` (native Rust `seam_payment::verify`
 * or `seam_payment::masked::verify_masked` — the exact same statement executed inside the zkVM guest).
 */
export interface SeamNativeVerification {
  ok: true;
  version: 1 | 2;
  branch_id: number;
  anchor: Bytes32;
  payment_ref: Bytes32;
  receiver_commitment: Bytes32;
  zatoshi?: number;
  masked_amount?: number;
  journal_hex: Hex;
}

export interface SeamCliOptions {
  /** Executable path (default: `process.env.SEAM_BIN ?? 'seam'`). */
  seamBin?: string;
  /** Optional prefix args before `verify-witness` (POSIX host paths). */
  argsPrefix?: readonly string[];
  /** Subprocess timeout in milliseconds (default: 30_000). */
  timeoutMs?: number;
  /** Optional custom runner for deterministic unit testing without spawning a binary. */
  runner?: (witnessJson: string, maskedAmount?: bigint) => Promise<string>;
}

/**
 * Invokes the native Rust `seam verify-witness` CLI on a serialized `PaymentWitness` JSON payload.
 * Writes the private witness to a temporary directory, executes without a shell,
 * deletes the temporary directory in `finally`, and strictly validates all public journal fields.
 */
export async function verifyWitnessWithSeamCli(
  witnessJson: string,
  options: SeamCliOptions & { maskedAmount?: bigint } = {},
): Promise<SeamNativeVerification> {
  let stdout: string;
  if (options.runner) {
    stdout = await options.runner(witnessJson, options.maskedAmount);
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'zeckout-witness-'));
    const filePath = join(dir, `${randomBytes(8).toString('hex')}.json`);
    try {
      writeFileSync(filePath, witnessJson, { encoding: 'utf8', mode: 0o600 });
      const bin = options.seamBin ?? process.env['SEAM_BIN'] ?? 'seam';
      const args: string[] = [...(options.argsPrefix ?? []), 'verify-witness', filePath];
      if (options.maskedAmount !== undefined) {
        args.push('--masked-amount', options.maskedAmount.toString());
      }
      const res = await execFileAsync(bin, args, {
        timeout: options.timeoutMs ?? 30_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      });
      stdout = res.stdout;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const parsed = JSON.parse(stdout.trim()) as Partial<SeamNativeVerification>;
  if (
    parsed.ok !== true ||
    (parsed.version !== 1 && parsed.version !== 2) ||
    typeof parsed.branch_id !== 'number' ||
    !Number.isInteger(parsed.branch_id) ||
    typeof parsed.anchor !== 'string' ||
    !BYTES32_HEX_RE.test(parsed.anchor) ||
    typeof parsed.payment_ref !== 'string' ||
    !BYTES32_HEX_RE.test(parsed.payment_ref) ||
    typeof parsed.receiver_commitment !== 'string' ||
    !BYTES32_HEX_RE.test(parsed.receiver_commitment) ||
    typeof parsed.journal_hex !== 'string' ||
    !HEX_RE.test(parsed.journal_hex)
  ) {
    throw new Error('Malformed JSON output from seam verify-witness');
  }
  return parsed as SeamNativeVerification;
}

/**
 * Creates a fail-closed `TxBindingVerifier` backed by the native Rust `seam verify-witness` CLI.
 * Expects `rawTx` to contain the serialized UTF-8 JSON `PaymentWitness` (with full Zcash tx bytes,
 * ZIP 221 MMR history proof, ZIP 244/248 `hashBlockCommitments`, and Orchard/Ironwood opening).
 *
 * Strictly binds the Rust statement's verified public journal to `order`, `hit`, and `note`:
 * - requires `order` context (fail-closed if missing)
 * - verifies `version` matches `order.masked` (`2` masked / `1` plain)
 * - verifies `branch_id === note.branchId`
 * - verifies `payment_ref === order.paymentRef` AND matches `parsePaymentMemo(note.memo)`
 * - verifies `receiver_commitment === order.receiverCommitment`
 * - plain orders: requires `res.zatoshi === note.valueZatoshi` and `>= order.expectedZatoshi`
 * - masked orders: passes expected `M = computeMaskedAmount(expectedZatoshi, saltHex, paymentRef)`
 *   to `seam verify-witness --masked-amount <M>` and requires `res.masked_amount === M`
 * - if witness JSON carries `opening.action_index`, verifies it equals `hit.actionIndex`
 */
export function createSeamCliTxBindingVerifier(options: SeamCliOptions = {}): TxBindingVerifier {
  return async (
    rawTx: Uint8Array,
    hit: CompactBlockHit,
    note: DecryptedNote,
    order?: WatchedOrder,
  ): Promise<boolean> => {
    try {
      if (!order) return false;
      if (!(rawTx instanceof Uint8Array) || rawTx.length === 0) return false;
      if (
        hit.txVersion !== note.txVersion ||
        hit.branchId !== note.branchId ||
        hit.actionIndex !== note.actionIndex
      ) {
        return false;
      }

      const witnessJson = new TextDecoder('utf-8', { fatal: true }).decode(rawTx);
      // Cross-check optional witness opening action index if present in JSON
      const rawObj = JSON.parse(witnessJson) as { opening?: { action_index?: unknown } };
      if (
        rawObj.opening?.action_index !== undefined &&
        rawObj.opening.action_index !== hit.actionIndex
      ) {
        return false;
      }

      const expectedMaskedAmount = order.masked
        ? computeMaskedAmount(order.expectedZatoshi, order.saltHex, order.paymentRef)
        : undefined;

      const res = await verifyWitnessWithSeamCli(witnessJson, {
        ...options,
        ...(expectedMaskedAmount !== undefined ? { maskedAmount: expectedMaskedAmount } : {}),
      });
      if (!res.ok) return false;

      // 1. Journal version & consensus branch binding
      if (res.version !== (order.masked ? 2 : 1)) return false;
      if (res.branch_id !== note.branchId) return false;

      // 2. Order paymentRef & memo binding (defeats cross-order witness replay)
      if (res.payment_ref.toLowerCase() !== order.paymentRef.toLowerCase()) return false;
      const memoRef = parsePaymentMemo(note.memo);
      if (!memoRef || memoRef.toLowerCase() !== res.payment_ref.toLowerCase()) return false;

      // 3. Receiver commitment binding
      if (res.receiver_commitment.toLowerCase() !== order.receiverCommitment.toLowerCase()) {
        return false;
      }

      // 4. Amount / masked amount binding
      if (order.masked) {
        if (res.masked_amount === undefined || BigInt(res.masked_amount) !== expectedMaskedAmount) {
          return false;
        }
      } else {
        if (res.zatoshi === undefined) return false;
        const verifiedZat = BigInt(res.zatoshi);
        if (verifiedZat !== note.valueZatoshi || verifiedZat < order.expectedZatoshi) {
          return false;
        }
      }

      return true;
    } catch {
      return false;
    }
  };
}
