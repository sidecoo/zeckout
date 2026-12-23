import { ZERO_INDEXER_V020_ENDPOINTS } from '@zeckout/sdk';
import {
  BSC_TESTNET_CHAIN_ID,
  DEFAULT_BSC_TESTNET_RPC,
  DEFAULT_TESTNET_LIGHTWALLETD,
  NU8_BRANCH_ID,
} from './types.js';
import type { ZcashDataSourceMode } from './zeroIndexer.js';

export interface TestnetReadOnlyConfig {
  lightwalletdEndpoint: string;
  /** Switchable Zcash data source mode (`lightwalletd` or Shielded Labs `zero-indexer-dual`). */
  dataSourceMode: ZcashDataSourceMode;
  /** Independent Zero-Indexer v0.2.0 endpoints for dual-source consensus cross-verification. */
  zeroIndexerEndpoints: readonly string[];
  bscRpcUrl: string;
  bscChainId: number;
  expectedBranchId: number;
  readOnly: true;
}

/**
 * Default read-only testnet configuration matching Day-1 verified endpoints
 * (`research/day1/lwd-check.log` & `research/day1/precompile_check.result.json`)
 * plus Shielded Labs Zero-Indexer v0.2.0 dual-source endpoints (`zero.zec.rocks` + `shield.fastz.cash`).
 * Never contains private keys, UIVKs, or spending keys.
 */
export function getTestnetReadOnlyConfig(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): TestnetReadOnlyConfig {
  const rawMode = env['ZECKOUT_DATA_SOURCE'];
  const dataSourceMode: ZcashDataSourceMode =
    rawMode === 'zero-indexer-dual' ? 'zero-indexer-dual' : 'lightwalletd';
  const customZeroEndpoints = env['ZECKOUT_ZERO_INDEXER_ENDPOINTS']
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    lightwalletdEndpoint: env['ZECKOUT_LIGHTWALLETD_URL'] ?? DEFAULT_TESTNET_LIGHTWALLETD,
    dataSourceMode,
    zeroIndexerEndpoints:
      customZeroEndpoints && customZeroEndpoints.length > 0
        ? customZeroEndpoints
        : ZERO_INDEXER_V020_ENDPOINTS.map((e) => e.url),
    bscRpcUrl: env['ZECKOUT_BSC_RPC_URL'] ?? DEFAULT_BSC_TESTNET_RPC,
    bscChainId: env['ZECKOUT_BSC_CHAIN_ID'] ? Number(env['ZECKOUT_BSC_CHAIN_ID']) : BSC_TESTNET_CHAIN_ID,
    expectedBranchId: NU8_BRANCH_ID,
    readOnly: true,
  };
}
