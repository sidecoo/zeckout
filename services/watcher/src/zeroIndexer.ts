import {
  crossVerifyZeroIndexers,
  NU8_CONSENSUS_BRANCH_ID,
  ZERO_INDEXER_V020_ENDPOINTS,
  type FetchLike,
  type ZeroIndexerConsensusResult,
  type ZeroIndexerCrossVerifyOptions,
} from '@zeckout/sdk';
import type { CompactBlockHit, DecryptedNote, LightwalletScanner, WatchedOrder } from './types.js';

export type ZcashDataSourceMode = 'lightwalletd' | 'zero-indexer-dual';

export interface ZeroIndexerCrossCheckedScannerOptions extends ZeroIndexerCrossVerifyOptions {
  /** Zero-Indexer v0.2.0 endpoints to cross-verify (defaults to zero.zec.rocks + shield.fastz.cash). */
  endpoints?: readonly string[];
  /**
   * Required chain name matching the primary scanner's Zcash network ('main' or 'test') so
   * mainnet indexers can never silently guard a testnet scanner (Opus 5.5 H2).
   */
  expectedChainName: 'main' | 'test';
  /**
   * When true (default), `getLatestHeight()` fails closed if dual-source same-height consensus
   * fails or if primary scanner height drifts past `maxHeightDrift` from consensus.
   */
  failClosed?: boolean;
  /** Optional callback receiving each consensus snapshot for observability/logging. */
  onConsensus?: (result: ZeroIndexerConsensusResult) => void;
  fetchImpl?: FetchLike;
}

/**
 * Wraps any `LightwalletScanner` with Shielded Labs Zero-Indexer v0.2.0 same-height dual-source
 * cross-verification (`https://zero.zec.rocks` + `https://shield.fastz.cash`, or custom network-matched
 * endpoints) to harden THREAT-MODEL.md A15 against tip spoofing / eclipse attacks on a single indexer.
 *
 * Scope: cross-verifies tip height, NU8 consensus branch (`0x42e13092`), chain name, vendor diversity,
 * and same-height `GetBlock(minHeight)` block `hash` + `prevHash`. Individual transaction authenticity
 * is verified cryptographically by `verifyTxBinding` (`seam verify-witness`) + Merkle/`blockCommitments`
 * against the on-chain BSC `ZcashHeaderRelay`.
 */
export class ZeroIndexerCrossCheckedScanner implements LightwalletScanner {
  private readonly primary: LightwalletScanner;
  private readonly endpoints: readonly string[];
  private readonly options: ZeroIndexerCrossCheckedScannerOptions;
  private lastConsensus: ZeroIndexerConsensusResult | null = null;

  constructor(primary: LightwalletScanner, options: ZeroIndexerCrossCheckedScannerOptions) {
    this.primary = primary;
    this.endpoints = options.endpoints ?? ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url);
    this.options = options;
  }

  getLastConsensus(): ZeroIndexerConsensusResult | null {
    return this.lastConsensus;
  }

  async verifyDualSourceConsensus(): Promise<ZeroIndexerConsensusResult> {
    const res = await crossVerifyZeroIndexers(this.endpoints, {
      minQuorum: this.options.minQuorum ?? 2,
      expectedBranchId: this.options.expectedBranchId ?? NU8_CONSENSUS_BRANCH_ID,
      expectedChainName: this.options.expectedChainName,
      maxHeightDrift: this.options.maxHeightDrift ?? 2,
      ...(this.options.requireVendorDiversity !== undefined
        ? { requireVendorDiversity: this.options.requireVendorDiversity }
        : {}),
      ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    this.lastConsensus = res;
    this.options.onConsensus?.(res);
    return res;
  }

  async getLatestHeight(): Promise<number> {
    const [primaryTip, consensus] = await Promise.all([
      this.primary.getLatestHeight(),
      this.verifyDualSourceConsensus(),
    ]);
    const failClosed = this.options.failClosed ?? true;
    if (!consensus.ok && failClosed) {
      throw new Error(`Zero-Indexer dual-source cross-check failed: ${consensus.errors.join('; ')}`);
    }
    if (consensus.ok && consensus.consensusHeight !== undefined) {
      const consensusNum = Number(consensus.consensusHeight);
      if (Number.isSafeInteger(consensusNum)) {
        const drift = Math.abs(primaryTip - consensusNum);
        const maxDrift = this.options.maxHeightDrift ?? 2;
        if (drift > maxDrift && failClosed) {
          throw new Error(
            `Primary scanner height (${primaryTip}) drifted by ${drift} blocks from Zero-Indexer consensus (${consensusNum})`,
          );
        }
        return Math.min(primaryTip, consensusNum);
      }
    }
    return primaryTip;
  }

  async scanCompactHits(fromHeight: number, toHeight: number, order: WatchedOrder): Promise<CompactBlockHit[]> {
    return this.primary.scanCompactHits(fromHeight, toHeight, order);
  }

  async fetchAndDecryptNote(hit: CompactBlockHit, uivk: string): Promise<DecryptedNote | null> {
    return this.primary.fetchAndDecryptNote(hit, uivk);
  }
}

export function createZeroIndexerCrossCheckedScanner(
  primary: LightwalletScanner,
  options: ZeroIndexerCrossCheckedScannerOptions,
): ZeroIndexerCrossCheckedScanner {
  return new ZeroIndexerCrossCheckedScanner(primary, options);
}
