import type { Address, Bytes32, CheckoutPayload, OrderMode, ZcashNetwork } from '@zeckout/sdk';

export interface ZeckoutReceiptFile {
  schema: 'zeckout-buyer-receipt/v2';
  chainId: number;
  contractAddress: Address;
  orderId: Bytes32;
  openNonce: Bytes32;
  opener: Address;
  payee: Address;
  assetKind: 'Erc20' | 'Native' | 'Erc721';
  asset: Address;
  amountOrTokenId: string;
  masked: boolean;
  zatoshi: string;
  zatoshiOrMask: string;
  saltHex: Bytes32;
  receiverUa: string;
  uivk?: string;
  deadline: string;
  mode: OrderMode;
  memo: string;
  zcashNetwork: ZcashNetwork;
  createdAtUtc: string;
}

export function payloadToReceipt(payload: CheckoutPayload): ZeckoutReceiptFile {
  return {
    schema: 'zeckout-buyer-receipt/v2',
    chainId: payload.chainId,
    contractAddress: payload.contractAddress,
    orderId: payload.orderId,
    openNonce: payload.openNonce,
    opener: payload.opener,
    payee: payload.payee,
    assetKind: payload.assetKind,
    asset: payload.asset,
    amountOrTokenId: payload.amountOrTokenId.toString(),
    masked: payload.masked,
    zatoshi: payload.zatoshi.toString(),
    zatoshiOrMask: payload.zatoshiOrMask.toString(),
    saltHex: payload.saltHex,
    receiverUa: payload.receiverUa,
    ...(payload.uivk ? { uivk: payload.uivk } : {}),
    deadline: payload.deadline.toString(),
    mode: payload.mode,
    memo: payload.memo,
    zcashNetwork: payload.zcashNetwork,
    createdAtUtc: new Date().toISOString(),
  };
}

export function receiptToPayload(raw: unknown): CheckoutPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Receipt must be a JSON object');
  }
  const r = raw as Record<string, unknown>;
  if (r.schema !== 'zeckout-buyer-receipt/v2') {
    throw new Error(`Unsupported receipt schema: ${String(r.schema ?? 'missing')}`);
  }
  const reqStr = (k: string): string => {
    const v = r[k];
    if (typeof v !== 'string' || v.length === 0) throw new Error(`Missing receipt field: ${k}`);
    return v;
  };
  const assetKind = reqStr('assetKind');
  if (assetKind !== 'Erc20' && assetKind !== 'Native' && assetKind !== 'Erc721') {
    throw new Error(`Invalid assetKind: ${assetKind}`);
  }
  const mode = reqStr('mode');
  if (mode !== 'PayerEnforceable' && mode !== 'OpenerTrusted' && mode !== 'ProofOnly') {
    throw new Error(`Invalid mode: ${mode}`);
  }
  const zcashNetwork = reqStr('zcashNetwork');
  if (zcashNetwork !== 'testnet' && zcashNetwork !== 'mainnet') {
    throw new Error(`Invalid zcashNetwork: ${zcashNetwork}`);
  }
  if (typeof r.chainId !== 'number' || !Number.isInteger(r.chainId)) {
    throw new Error('Invalid chainId');
  }
  if (typeof r.masked !== 'boolean') {
    throw new Error('Invalid masked flag');
  }

  return {
    chainId: r.chainId,
    contractAddress: reqStr('contractAddress') as Address,
    orderId: reqStr('orderId') as Bytes32,
    openNonce: reqStr('openNonce') as Bytes32,
    opener: reqStr('opener') as Address,
    payee: reqStr('payee') as Address,
    assetKind,
    asset: reqStr('asset') as Address,
    amountOrTokenId: BigInt(reqStr('amountOrTokenId')),
    masked: r.masked,
    zatoshi: BigInt(reqStr('zatoshi')),
    zatoshiOrMask: BigInt(reqStr('zatoshiOrMask')),
    saltHex: reqStr('saltHex') as Bytes32,
    receiverUa: reqStr('receiverUa'),
    ...(typeof r.uivk === 'string' && r.uivk.length > 0 ? { uivk: r.uivk } : {}),
    deadline: BigInt(reqStr('deadline')),
    mode,
    memo: reqStr('memo'),
    zcashNetwork,
  };
}

export function serializeReceiptJson(payload: CheckoutPayload): string {
  return JSON.stringify(payloadToReceipt(payload), null, 2);
}

export function parseReceiptJson(text: string): CheckoutPayload {
  const parsed: unknown = JSON.parse(text);
  return receiptToPayload(parsed);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const norm = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Fixed independent Zeckout verifier origin (closes ZK-RT-12 when embedded on a third-party merchant site). */
export const DEFAULT_VERIFIER_ORIGIN = 'https://zeckout.sidecoo.com';

/**
 * Encodes a buyer protection receipt into a URL fragment (`#...`).
 * Fragments are never sent in HTTP requests to servers, though browsers may record the URL
 * in local/synced history until `verify.html` strips the fragment via `history.replaceState`.
 */
export function encodeReceiptFragment(payload: CheckoutPayload): string {
  const json = JSON.stringify(payloadToReceipt(payload));
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodeReceiptFragment(hash: string): CheckoutPayload {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean) throw new Error('Empty URL fragment');
  const bytes = base64UrlToBytes(clean);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return parseReceiptJson(text);
}

export function buildVerifyPageUrl(
  payload: CheckoutPayload,
  baseOrigin: string = DEFAULT_VERIFIER_ORIGIN,
): string {
  const frag = encodeReceiptFragment(payload);
  const prefix = `${baseOrigin.replace(/\/$/, '')}/verify.html`;
  return `${prefix}#${frag}`;
}

export function triggerReceiptDownload(payload: CheckoutPayload): void {
  const json = serializeReceiptJson(payload);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const shortId = payload.orderId.slice(2, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zeckout-${shortId}.zeckout-receipt.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Formula-safe CSV cell encoder (CWE-1236 / spreadsheet formula injection defense).
 * Any string whose first character (or first non-whitespace character) is one of
 * `=`, `+`, `-`, `@`, `\t`, `\r` is prefixed with a single quote (`'`) before RFC-4180 quoting.
 */
export function sanitizeCsvFormulaCell(raw: string): string {
  const value = String(raw);
  const needsPrefix =
    /^[=+\-@\t\r]/.test(value) || /^\s+[=+\-@]/.test(value);
  const neutralized = needsPrefix ? `'${value}` : value;
  const escaped = neutralized.replace(/"/g, '""');
  return /[",\r\n]/.test(escaped) ? `"${escaped}"` : escaped;
}

export interface SelectiveUivkAuditPackage {
  schema: 'zeckout-selective-uivk-audit/v1';
  exportedAtUtc: string;
  scope: 'single-order-isolated-zip32-uivk';
  chainId: number;
  contractAddress: Address;
  orderId: Bytes32;
  paymentRef: string;
  receiverCommitment: string;
  opener: Address;
  payee: Address;
  assetKind: CheckoutPayload['assetKind'];
  asset: Address;
  amountOrTokenId: string;
  mode: OrderMode;
  masked: boolean;
  zatoshi: string;
  zatoshiOrMask: string;
  zcashNetwork: ZcashNetwork;
  receiverUa: string;
  uivk: string;
  memo: string;
  uivkPallasMatch: boolean | null;
  onChainStatus: string;
  isolationNote: string;
}

export function buildSelectiveUivkAuditPackage(
  payload: CheckoutPayload,
  meta: {
    paymentRef: string;
    receiverCommitment: string;
    uivkPallasMatch: boolean | null;
    onChainStatus: string;
    exportedAtUtc?: string;
  },
): SelectiveUivkAuditPackage {
  return {
    schema: 'zeckout-selective-uivk-audit/v1',
    exportedAtUtc: meta.exportedAtUtc ?? new Date().toISOString(),
    scope: 'single-order-isolated-zip32-uivk',
    chainId: payload.chainId,
    contractAddress: payload.contractAddress,
    orderId: payload.orderId,
    paymentRef: meta.paymentRef,
    receiverCommitment: meta.receiverCommitment,
    opener: payload.opener,
    payee: payload.payee,
    assetKind: payload.assetKind,
    asset: payload.asset,
    amountOrTokenId: payload.amountOrTokenId.toString(),
    mode: payload.mode,
    masked: payload.masked,
    zatoshi: payload.zatoshi.toString(),
    zatoshiOrMask: payload.zatoshiOrMask.toString(),
    zcashNetwork: payload.zcashNetwork,
    receiverUa: payload.receiverUa,
    uivk: payload.uivk ?? '',
    memo: payload.memo,
    uivkPallasMatch: meta.uivkPallasMatch,
    onChainStatus: meta.onChainStatus,
    isolationNote:
      'Single-order ZIP-32 account UIVK reveals only this order incoming note; never exposes a full-wallet viewing key.',
  };
}

export function serializeSelectiveAuditJson(pkg: SelectiveUivkAuditPackage): string {
  return JSON.stringify(pkg, null, 2);
}

const AUDIT_CSV_HEADERS: readonly (keyof SelectiveUivkAuditPackage)[] = [
  'schema',
  'exportedAtUtc',
  'scope',
  'chainId',
  'contractAddress',
  'orderId',
  'paymentRef',
  'receiverCommitment',
  'opener',
  'payee',
  'assetKind',
  'asset',
  'amountOrTokenId',
  'mode',
  'masked',
  'zatoshi',
  'zatoshiOrMask',
  'zcashNetwork',
  'receiverUa',
  'uivk',
  'memo',
  'uivkPallasMatch',
  'onChainStatus',
  'isolationNote',
];

export function serializeSelectiveAuditCsv(pkg: SelectiveUivkAuditPackage): string {
  const headerLine = AUDIT_CSV_HEADERS.map((h) => sanitizeCsvFormulaCell(String(h))).join(',');
  const rowLine = AUDIT_CSV_HEADERS.map((key) => {
    const val = pkg[key];
    return sanitizeCsvFormulaCell(val === null || val === undefined ? '' : String(val));
  }).join(',');
  return `${headerLine}\r\n${rowLine}\r\n`;
}

export function triggerSelectiveAuditDownload(
  pkg: SelectiveUivkAuditPackage,
  format: 'json' | 'csv',
): void {
  const content =
    format === 'json' ? serializeSelectiveAuditJson(pkg) : serializeSelectiveAuditCsv(pkg);
  const mime = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const shortId = pkg.orderId.slice(2, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zeckout-audit-${shortId}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
