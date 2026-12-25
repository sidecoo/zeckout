#!/usr/bin/env node
/**
 * Zero-Custody BSC Mainnet (Chain 56) Zcash NU8 Equihash Light Client Deployer & Dry-Run Harness.
 *
 * Deploys ONLY the zero-custody, read-only Zcash Mainnet NU8 PoW light client:
 *   - ZcashEquihash (Equihash 200,9 via BSC 0x09 BLAKE2b F precompile)
 *   - ZcashHeaderRelay (configured for ZCASH_MAINNET, NU7/NU8 ZIP-218 rules, zero user funds held)
 *   - submitHeaders(...) verifying 3-6 consecutive real Zcash Mainnet NU8 block headers on-chain
 *
 * Default mode is --dry-run (spawns a local Anvil fork of BSC Mainnet Chain 56 using Anvil's
 * disposable test account #0 — NEVER touches any real wallet or sends live transactions).
 *
 * Usage:
 *   node scripts/deploy-mainnet-lightclient.mjs --dry-run [--headers 4] [--gas-price-gwei 0.05]
 *   PRIVATE_KEY=0x... node scripts/deploy-mainnet-lightclient.mjs --broadcast [--headers 4] [--gas-price-gwei 0.05] [--verify]
 */

import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeFunctionData, decodeFunctionResult, parseAbi } from 'viem';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const CONTRACTS_DIR = join(REPO_ROOT, 'contracts');
const CHECKPOINT_OUT = join(CONTRACTS_DIR, 'config', 'mainnet-checkpoint-nu8.json');
const EVIDENCE_OUT = join(REPO_ROOT, 'evidence', 'mainnet-lightclient.json');

const ANVIL_DEFAULT_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const BSC_MAINNET_RPCS = [
  process.env.BSC_MAINNET_RPC_URL,
  'https://bsc-dataseed.binance.org',
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-dataseed1.ninicoin.io',
  'https://bsc-rpc.publicnode.com',
].filter(Boolean);

const RELAY_ABI = parseAbi([
  'function networkId() view returns (bytes32)',
  'function checkpointHash() view returns (bytes32)',
  'function checkpointHeight() view returns (uint256)',
  'function bestChainTip() view returns (bytes32 hash, uint256 height, uint256 chainWork)',
  'function bestBlockHashAt(uint256 height) view returns (bytes32)',
  'function isInBestChain(bytes32 hash) view returns (bool)',
  'function headerOf(bytes32 hash) view returns ((bool known, bytes32 prevHash, uint256 height, uint256 time, uint256 bits, uint256 chainWork, bytes32 merkleRoot, bytes32 blockCommitments))',
  'function submitHeader(bytes header) returns (bytes32)',
]);

function parseArgs(argv) {
  const args = {
    mode: 'dry-run',
    headers: 4,
    gasPriceGwei: 0.05,
    rpcUrl: null,
    skipFetch: false,
    verify: true,
    port: 18545 + Math.floor(Math.random() * 1000),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--broadcast') args.mode = 'broadcast';
    else if (a === '--dry-run') args.mode = 'dry-run';
    else if (a === '--skip-fetch') args.skipFetch = true;
    else if (a === '--no-verify') args.verify = false;
    else if (a === '--verify') args.verify = true;
    else if (a === '--headers') args.headers = Number(argv[++i]);
    else if (a === '--gas-price-gwei') args.gasPriceGwei = Number(argv[++i]);
    else if (a === '--rpc') args.rpcUrl = argv[++i];
    else if (a === '--port') args.port = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!Number.isInteger(args.headers) || args.headers < 3 || args.headers > 6) {
    throw new Error('--headers must be an integer between 3 and 6');
  }
  if (!Number.isFinite(args.gasPriceGwei) || args.gasPriceGwei <= 0) {
    throw new Error('--gas-price-gwei must be > 0');
  }
  return args;
}

function foundryBin(tool) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidate = join(home, '.foundry', 'bin', `${tool}${ext}`);
  return existsSync(candidate) ? candidate : `${tool}${ext}`;
}

function sha256dHexInternal(rawHeaderHex) {
  const buf = Buffer.from(rawHeaderHex.replace(/^0x/, ''), 'hex');
  const h1 = createHash('sha256').update(buf).digest();
  const h2 = createHash('sha256').update(h1).digest();
  return '0x' + h2.toString('hex');
}

function reverseBytes32Hex(hex) {
  const clean = hex.replace(/^0x/, '');
  const buf = Buffer.from(clean, 'hex');
  buf.reverse();
  return '0x' + buf.toString('hex');
}

function readUint32LE(rawHex, byteOffset) {
  const clean = rawHex.replace(/^0x/, '');
  const buf = Buffer.from(clean.slice(byteOffset * 2, byteOffset * 2 + 8), 'hex');
  return buf.readUInt32LE(0);
}

function flipHexByte(hex, byteOffset) {
  const body = hex.replace(/^0x/, '');
  const idx = byteOffset * 2;
  const orig = parseInt(body.slice(idx, idx + 2), 16);
  const flipped = (orig ^ 0x01).toString(16).padStart(2, '0');
  return `0x${body.slice(0, idx)}${flipped}${body.slice(idx + 2)}`;
}

async function fetchJson(url, opts = {}) {
  const resp = await fetch(url, { ...opts, signal: AbortSignal.timeout(15_000) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}`);
  return resp.json();
}

async function resolveWorkingBscRpc(explicitRpc) {
  const candidates = explicitRpc ? [explicitRpc] : BSC_MAINNET_RPCS;
  for (const url of candidates) {
    try {
      const data = await fetchJson(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      });
      if (data.result && parseInt(data.result, 16) === 56) {
        return url;
      }
    } catch {
      // try next RPC
    }
  }
  throw new Error(`No reachable BSC Mainnet (chainId 56) RPC found in: ${candidates.join(', ')}`);
}

async function fetchRealZcashMainnetNu8Data(headersCount) {
  console.log(`\n[1/4] Fetching 113 context blocks + ${headersCount} consecutive real Zcash Mainnet NU8 headers...`);
  const page1 = await fetchJson('https://api.blockchair.com/zcash/blocks?limit=100&s=id(desc)');
  const page2 = await fetchJson('https://api.blockchair.com/zcash/blocks?limit=60&offset=100&s=id(desc)');
  const combined = [...(page1.data ?? []), ...(page2.data ?? [])];
  if (combined.length < 130) {
    throw new Error(`Expected >= 130 Zcash Mainnet blocks from Blockchair, got ${combined.length}`);
  }

  // Deduplicate & index by height
  const byHeight = new Map();
  for (const b of combined) {
    byHeight.set(Number(b.id), b);
  }
  const maxHeight = Math.max(...byHeight.keys());
  // Leave a 10-block safety margin below tip so raw_block cache is guaranteed settled and reorg-free
  const tipHeight = maxHeight - 10;
  const checkpointHeight = tipHeight - headersCount;
  if (checkpointHeight < 3_543_405 + 113) {
    throw new Error(`Checkpoint height ${checkpointHeight} is not safely post-NU7 (3,543,405)`);
  }

  const contextTimes = [];
  const contextBits = [];
  for (let h = checkpointHeight - 112; h <= checkpointHeight; h++) {
    const b = byHeight.get(h);
    if (!b) throw new Error(`Missing context block at height ${h}`);
    const unixTime = Math.floor(Date.parse(b.time.replace(' ', 'T') + 'Z') / 1000);
    contextTimes.push(unixTime);
    contextBits.push(Number(b.bits));
  }
  const cpBlock = byHeight.get(checkpointHeight);
  const checkpointHashDisplay = cpBlock.hash.toLowerCase();
  const checkpointHashInternal = reverseBytes32Hex(checkpointHashDisplay);

  const rawHeaders = [];
  const headerSummaries = [];
  let expectedPrevInternal = checkpointHashInternal;

  for (let h = checkpointHeight + 1; h <= tipHeight; h++) {
    const rawResp = await fetchJson(`https://api.blockchair.com/zcash/raw/block/${h}`);
    const rawBlock = rawResp.data?.[String(h)]?.raw_block;
    if (!rawBlock || rawBlock.length < 1487 * 2) {
      throw new Error(`Failed to fetch 1487-byte raw header for Zcash Mainnet block #${h}`);
    }
    const headerHex = '0x' + rawBlock.slice(0, 1487 * 2).toLowerCase();
    const solPrefix = headerHex.slice(2 + 140 * 2, 2 + 143 * 2);
    if (solPrefix !== 'fd4005') {
      throw new Error(`Block #${h} unexpected Equihash solution prefix ${solPrefix} (expected fd4005)`);
    }
    const prevInternal = '0x' + headerHex.slice(2 + 4 * 2, 2 + 36 * 2);
    if (prevInternal.toLowerCase() !== expectedPrevInternal.toLowerCase()) {
      throw new Error(`Block #${h} prevHash mismatch: got ${prevInternal}, expected ${expectedPrevInternal}`);
    }
    const blockHashInternal = sha256dHexInternal(headerHex);
    const blockHashDisplay = reverseBytes32Hex(blockHashInternal).slice(2);
    const expectedDisplay = byHeight.get(h)?.hash?.toLowerCase();
    if (expectedDisplay && blockHashDisplay !== expectedDisplay) {
      throw new Error(`Block #${h} SHA256d hash mismatch: ${blockHashDisplay} != ${expectedDisplay}`);
    }
    const headerTime = readUint32LE(headerHex, 100);
    const headerBits = readUint32LE(headerHex, 104);
    const merkleRoot = '0x' + headerHex.slice(2 + 36 * 2, 2 + 68 * 2);
    const blockCommitments = '0x' + headerHex.slice(2 + 68 * 2, 2 + 100 * 2);

    rawHeaders.push(headerHex);
    headerSummaries.push({
      height: h,
      hashInternal: blockHashInternal,
      hashDisplay: blockHashDisplay,
      prevHashInternal: prevInternal,
      time: headerTime,
      bits: headerBits,
      bitsHex: '0x' + headerBits.toString(16).padStart(8, '0'),
      merkleRoot,
      blockCommitments,
    });
    expectedPrevInternal = blockHashInternal;
    console.log(`  fetched Zcash Mainnet NU8 #${h} (${blockHashDisplay.slice(0, 18)}… · bits=0x${headerBits.toString(16)} · 1487 B)`);
  }

  const checkpointPayload = {
    description: `Real Zcash Mainnet NU8 checkpoint at height ${checkpointHeight} with 113 context blocks and ${headersCount} consecutive Equihash (200,9) headers (#${checkpointHeight + 1}..#${tipHeight})`,
    network: 'Zcash Mainnet',
    nu7_activation_height: 3543405,
    nu8_branch_id: '0x42E13092',
    fetched_at_utc: new Date().toISOString(),
    source: 'https://api.blockchair.com/zcash/',
    checkpoint_height: checkpointHeight,
    checkpoint_hash: checkpointHashInternal,
    checkpoint_hash_display: checkpointHashDisplay,
    context_times: contextTimes,
    context_bits: contextBits,
    raw_headers: rawHeaders,
    headers_meta: headerSummaries,
  };

  writeFileSync(CHECKPOINT_OUT, JSON.stringify(checkpointPayload, null, 2) + '\n', 'utf8');
  console.log(`  wrote ${CHECKPOINT_OUT}`);
  return checkpointPayload;
}

async function rpcCall(rpcUrl, method, params) {
  const resp = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await resp.json();
  return json;
}

async function waitForAnvil(rpcUrl) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await rpcCall(rpcUrl, 'eth_chainId', []);
      if (r.result) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Anvil failed to start on ${rpcUrl}`);
}

async function verifyDeployedRelayOnRpc(rpcUrl, relayAddr, checkpoint) {
  async function callView(fn, args = []) {
    const data = encodeFunctionData({ abi: RELAY_ABI, functionName: fn, args });
    const res = await rpcCall(rpcUrl, 'eth_call', [{ to: relayAddr, data }, 'latest']);
    if (res.error) throw new Error(`${fn}() reverted: ${res.error.message}`);
    return decodeFunctionResult({ abi: RELAY_ABI, functionName: fn, data: res.result });
  }

  const [netId, cpHash, cpHeight, tip] = await Promise.all([
    callView('networkId'),
    callView('checkpointHash'),
    callView('checkpointHeight'),
    callView('bestChainTip'),
  ]);
  const [tipHash, tipHeight, tipWork] = tip;
  const expectedTip = checkpoint.headers_meta[checkpoint.headers_meta.length - 1];
  if (Number(cpHeight) !== checkpoint.checkpoint_height) {
    throw new Error(`checkpointHeight mismatch: ${cpHeight} != ${checkpoint.checkpoint_height}`);
  }
  if (cpHash.toLowerCase() !== checkpoint.checkpoint_hash.toLowerCase()) {
    throw new Error(`checkpointHash mismatch`);
  }
  if (Number(tipHeight) !== expectedTip.height) {
    throw new Error(`tipHeight mismatch: ${tipHeight} != ${expectedTip.height}`);
  }
  if (tipHash.toLowerCase() !== expectedTip.hashInternal.toLowerCase()) {
    throw new Error(`tipHash mismatch: ${tipHash} != ${expectedTip.hashInternal}`);
  }

  for (const h of checkpoint.headers_meta) {
    const [inBest, storedHash] = await Promise.all([
      callView('isInBestChain', [h.hashInternal]),
      callView('bestBlockHashAt', [BigInt(h.height)]),
    ]);
    if (!inBest || storedHash.toLowerCase() !== h.hashInternal.toLowerCase()) {
      throw new Error(`Header #${h.height} failed best-chain verification`);
    }
  }

  // Adversarial check: flip 1 bit inside Equihash solution of header[0] -> MUST revert InvalidEquihashSolution (0xb132f215) or HashAboveTarget (0x93438daa)
  // Note: header[0] is already known, flipping a byte in the solution changes its SHA256d blockHash so it passes BlockAlreadyKnown and hits Equihash check!
  const tamperedHeader = flipHexByte(checkpoint.raw_headers[0], 160);
  const badCallData = encodeFunctionData({
    abi: RELAY_ABI,
    functionName: 'submitHeader',
    args: [tamperedHeader],
  });
  const badRes = await rpcCall(rpcUrl, 'eth_call', [{ to: relayAddr, data: badCallData }, 'latest']);
  const errData =
    typeof badRes.error?.data === 'string'
      ? badRes.error.data
      : typeof badRes.error?.data?.data === 'string'
        ? badRes.error.data.data
        : '';
  const selector = errData.slice(0, 10).toLowerCase();
  if (!badRes.error || (selector !== '0xb132f215' && selector !== '0x93438daa')) {
    throw new Error(`Expected Equihash tamper revert 0xb132f215/0x93438daa, got ${JSON.stringify(badRes)}`);
  }

  return {
    networkId: netId,
    checkpointHeight: Number(cpHeight),
    checkpointHash: cpHash,
    tipHeight: Number(tipHeight),
    tipHash,
    chainWork: tipWork.toString(),
    tamperRevertSelector: selector,
  };
}

function readBroadcastSummary() {
  const broadcastFile = join(
    CONTRACTS_DIR,
    'broadcast',
    'DeployMainnetLightClient.s.sol',
    '56',
    'run-latest.json',
  );
  if (!existsSync(broadcastFile)) {
    throw new Error(`Broadcast artifact not found: ${broadcastFile}`);
  }
  const data = JSON.parse(readFileSync(broadcastFile, 'utf8'));
  const txs = data.transactions ?? [];
  const receipts = data.receipts ?? [];
  let totalGas = 0n;
  let equihashAddress = null;
  let equihashDeployTx = null;
  let equihashGas = 0n;
  let relayAddress = null;
  let relayDeployTx = null;
  let relayGas = 0n;
  let submitTx = null;
  let submitGas = 0n;

  for (let i = 0; i < txs.length; i++) {
    const tx = txs[i];
    const rcpt = receipts[i];
    const gasUsed = BigInt(rcpt?.gasUsed ?? tx.transaction?.gas ?? '0x0');
    totalGas += gasUsed;
    if (tx.contractName === 'ZcashEquihash') {
      equihashAddress = tx.contractAddress;
      equihashDeployTx = tx.hash;
      equihashGas = gasUsed;
    } else if (tx.contractName === 'ZcashHeaderRelay' && tx.transactionType === 'CREATE') {
      relayAddress = tx.contractAddress;
      relayDeployTx = tx.hash;
      relayGas = gasUsed;
    } else if (tx.function && tx.function.startsWith('submitHeaders')) {
      submitTx = tx.hash;
      submitGas = gasUsed;
    }
  }
  return {
    broadcastFile,
    totalGas,
    equihashAddress,
    equihashDeployTx,
    equihashGas,
    relayAddress,
    relayDeployTx,
    relayGas,
    submitTx,
    submitGas,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  console.log('========================================================================');
  console.log(`  Zeckout v5 — Zero-Custody BSC Mainnet (Chain 56) Zcash NU8 Light Client`);
  console.log(`  Mode: ${args.mode.toUpperCase()} | Headers: ${args.headers} | Gas Price: ${args.gasPriceGwei} gwei`);
  console.log('========================================================================');

  const checkpoint =
    args.skipFetch && existsSync(CHECKPOINT_OUT)
      ? JSON.parse(readFileSync(CHECKPOINT_OUT, 'utf8'))
      : await fetchRealZcashMainnetNu8Data(args.headers);

  const bscMainnetRpc = await resolveWorkingBscRpc(args.rpcUrl);
  console.log(`\n[2/4] BSC Mainnet (Chain 56) upstream RPC: ${bscMainnetRpc}`);

  const forgePath = foundryBin('forge');
  const anvilPath = foundryBin('anvil');
  const gasPriceWei = BigInt(Math.round(args.gasPriceGwei * 1e9));

  let anvilProc = null;
  let targetRpc = bscMainnetRpc;
  let privateKey = null;

  if (args.mode === 'dry-run') {
    targetRpc = `http://127.0.0.1:${args.port}`;
    console.log(`  Starting local Anvil fork of BSC Mainnet (chainId 56) at ${targetRpc}...`);
    anvilProc = spawn(
      anvilPath,
      ['--fork-url', bscMainnetRpc, '--chain-id', '56', '--port', String(args.port), '--silent'],
      { cwd: CONTRACTS_DIR, stdio: 'ignore' },
    );
    await waitForAnvil(targetRpc);
    privateKey = ANVIL_DEFAULT_PK;
  } else {
    privateKey = process.env.PRIVATE_KEY || process.env.MASTER_PRIVATE_KEY;
    if (!privateKey) {
      throw new Error('Broadcast mode requires PRIVATE_KEY (or MASTER_PRIVATE_KEY) in environment');
    }
  }

  try {
    console.log(`\n[3/4] Running forge script DeployMainnetLightClient.s.sol (${args.mode})...`);
    const forgeArgs = [
      'script',
      'script/DeployMainnetLightClient.s.sol',
      '--rpc-url',
      targetRpc,
      '--chain',
      '56',
      '--broadcast',
      '--legacy',
      '--with-gas-price',
      gasPriceWei.toString(),
      '--private-key',
      privateKey,
      '-vv',
    ];
    if (args.mode === 'broadcast' && args.verify) {
      forgeArgs.push('--verify', '--verifier', 'sourcify');
    }

    const out = execFileSync(forgePath, forgeArgs, {
      cwd: CONTRACTS_DIR,
      encoding: 'utf8',
      env: {
        ...process.env,
        ZECKOUT_RELAY_PARAMS: './config/relay-mainnet.json',
        ZECKOUT_RELAY_CHECKPOINT: './config/mainnet-checkpoint-nu8.json',
      },
    });
    console.log(out.trim().split('\n').slice(-18).join('\n'));

    const summary = readBroadcastSummary();
    if (!summary.relayAddress) {
      throw new Error('Could not extract ZcashHeaderRelay address from broadcast output');
    }

    console.log(`\n[4/4] Verifying deployed BSC Chain-56 ZcashHeaderRelay state & 1-bit Equihash tamper rejection...`);
    const verified = await verifyDeployedRelayOnRpc(targetRpc, summary.relayAddress, checkpoint);

    const totalCostWei = summary.totalGas * gasPriceWei;
    const totalCostBnb = Number(totalCostWei) / 1e18;
    const perHeaderGas = Math.round(Number(summary.submitGas) / checkpoint.raw_headers.length);

    console.log('\n========================================================================');
    console.log(`  ${args.mode === 'dry-run' ? 'ANVIL CHAIN-56 FORK DRY-RUN PASSED' : 'BSC MAINNET (CHAIN 56) LIVE DEPLOYMENT PASSED'}`);
    console.log('========================================================================');
    console.log(`  ZcashEquihash      : ${summary.equihashAddress} (${summary.equihashGas.toString()} gas)`);
    console.log(`  ZcashHeaderRelay   : ${summary.relayAddress} (${summary.relayGas.toString()} gas)`);
    console.log(`  submitHeaders (${checkpoint.raw_headers.length})  : ${summary.submitGas.toString()} gas (~${perHeaderGas.toLocaleString()} gas/header)`);
    console.log(`  Total Gas          : ${summary.totalGas.toLocaleString()} gas`);
    console.log(`  Cost @ ${args.gasPriceGwei} gwei : ${totalCostBnb.toFixed(6)} BNB (~$${(totalCostBnb * 646).toFixed(2)} @ $646/BNB)`);
    console.log(`  Verified ZEC Range : #${checkpoint.checkpoint_height} -> #${verified.tipHeight} (chainWork=${verified.chainWork})`);
    console.log(`  Tamper Revert      : ${verified.tamperRevertSelector} (InvalidEquihashSolution / HashAboveTarget)`);

    if (totalCostBnb > 0.0006) {
      throw new Error(`Estimated BNB cost ${totalCostBnb.toFixed(6)} BNB exceeds budget ceiling 0.0006 BNB!`);
    }

    mkdirSync(dirname(EVIDENCE_OUT), { recursive: true });
    if (args.mode === 'broadcast') {
      const evidencePayload = {
        deployed: true,
        custody: 'zero-custody-read-only',
        chainId: 56,
        network: 'BSC Mainnet',
        zcashNetwork: 'Zcash Mainnet NU8 (0x42E13092)',
        deployedAtUtc: new Date().toISOString(),
        gasPriceGwei: args.gasPriceGwei,
        totalGasUsed: summary.totalGas.toString(),
        totalCostBnb: totalCostBnb.toFixed(6),
        contracts: {
          ZcashEquihash: {
            address: summary.equihashAddress,
            deployTx: summary.equihashDeployTx,
            gasUsed: summary.equihashGas.toString(),
            bscscanUrl: `https://bscscan.com/address/${summary.equihashAddress}`,
            sourcifyUrl: `https://repo.sourcify.dev/56/${summary.equihashAddress}`,
          },
          ZcashHeaderRelay: {
            address: summary.relayAddress,
            deployTx: summary.relayDeployTx,
            gasUsed: summary.relayGas.toString(),
            bscscanUrl: `https://bscscan.com/address/${summary.relayAddress}`,
            sourcifyUrl: `https://repo.sourcify.dev/56/${summary.relayAddress}`,
          },
        },
        submitHeadersTx: {
          txHash: summary.submitTx,
          gasUsed: summary.submitGas.toString(),
          bscscanUrl: `https://bscscan.com/tx/${summary.submitTx}`,
        },
        checkpoint: {
          height: checkpoint.checkpoint_height,
          hashInternal: checkpoint.checkpoint_hash,
          hashDisplay: checkpoint.checkpoint_hash_display,
        },
        verifiedTip: {
          height: verified.tipHeight,
          hashInternal: verified.tipHash,
          hashDisplay: reverseBytes32Hex(verified.tipHash).slice(2),
          chainWork: verified.chainWork,
        },
        verifiedHeaders: checkpoint.headers_meta,
        tamperRevertSelector: verified.tamperRevertSelector,
      };
      writeFileSync(EVIDENCE_OUT, JSON.stringify(evidencePayload, null, 2) + '\n', 'utf8');
      console.log(`  Wrote live Mainnet evidence -> ${EVIDENCE_OUT}`);
    } else {
      // Remove ephemeral Anvil Chain-56 broadcast artifact so dry-run never looks like a live Mainnet broadcast in git
      const broadcastDir56 = join(CONTRACTS_DIR, 'broadcast', 'DeployMainnetLightClient.s.sol', '56');
      if (existsSync(broadcastDir56)) {
        rmSync(broadcastDir56, { recursive: true, force: true });
      }
      // Keep dry-run metadata in evidence/mainnet-lightclient.json if not yet live deployed
      const existingLive =
        existsSync(EVIDENCE_OUT) && JSON.parse(readFileSync(EVIDENCE_OUT, 'utf8')).deployed === true;
      if (!existingLive) {
        const dryRunPayload = {
          deployed: false,
          custody: 'zero-custody-read-only',
          chainId: 56,
          network: 'BSC Mainnet',
          zcashNetwork: 'Zcash Mainnet NU8 (0x42E13092)',
          dryRunVerifiedAtUtc: new Date().toISOString(),
          dryRunSummary: {
            forkRpc: bscMainnetRpc,
            gasPriceGwei: args.gasPriceGwei,
            equihashGas: summary.equihashGas.toString(),
            relayGas: summary.relayGas.toString(),
            submitHeadersGas: summary.submitGas.toString(),
            totalGas: summary.totalGas.toString(),
            estimatedCostBnb: totalCostBnb.toFixed(6),
            headersCount: checkpoint.raw_headers.length,
            checkpointHeight: checkpoint.checkpoint_height,
            verifiedTipHeight: verified.tipHeight,
            chainWork: verified.chainWork,
            tamperRevertSelector: verified.tamperRevertSelector,
          },
          contracts: null,
          submitHeadersTx: null,
          verifiedHeaders: [],
        };
        writeFileSync(EVIDENCE_OUT, JSON.stringify(dryRunPayload, null, 2) + '\n', 'utf8');
        console.log(`  Wrote dry-run evidence placeholder -> ${EVIDENCE_OUT}`);
      }
      console.log('\n  Ready for Mainnet Broadcast (serial execution with master#0):');
      console.log(`    PRIVATE_KEY=<MASTER_0_PK> node scripts/deploy-mainnet-lightclient.mjs --broadcast --headers ${args.headers} --gas-price-gwei ${args.gasPriceGwei} --verify`);
    }
  } finally {
    if (anvilProc) {
      anvilProc.kill();
    }
  }
}

main().catch((err) => {
  console.error('\n[ERROR]', err instanceof Error ? err.message : err);
  process.exit(1);
});
