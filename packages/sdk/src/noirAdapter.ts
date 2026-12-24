import {
  WalletReadyState,
  type ConnectOptions,
  type ZcashChainId,
  type ZcashConnection,
  type ZcashSendTransactionRequest,
  type ZcashWalletAdapter,
} from '@rhea-finance/zcash-wallet-adapter/core';
import {
  NoirZcashWalletAdapter,
  type InjectedNoirWallet,
  type NoirWindow,
  type NoirZcashProvider,
  type NoirZcashWalletAdapterOptions,
} from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { computeCheckoutPayloadDigest, formatZatoshiAsZec } from './crypto.js';
import { buildZip321Uri } from './zip321.js';
import type { CheckoutPayload, CheckoutVerificationResult, ZcashNetwork } from './types.js';

export { NoirZcashWalletAdapter, WalletReadyState };
export type {
  ConnectOptions,
  InjectedNoirWallet,
  NoirWindow,
  NoirZcashProvider,
  NoirZcashWalletAdapterOptions,
  ZcashChainId,
  ZcashConnection,
  ZcashSendTransactionRequest,
  ZcashWalletAdapter,
};

export interface DetectedNoirWallet {
  detected: boolean;
  version: string | null;
  provider: NoirZcashProvider | null;
}

/**
 * Inspects `window.noirwallet` (the canonical NoirWallet Chrome extension namespace
 * used by `@rhea-finance/zcash-wallet-adapter@0.2.14`).
 * Note: NoirWallet only injects on `https://` origins and `http://localhost` (not `127.0.0.1`).
 */
export function detectInjectedNoirWallet(
  win?: NoirWindow,
): DetectedNoirWallet {
  const target =
    win ?? (typeof window !== 'undefined' ? (window as unknown as NoirWindow) : undefined);
  const injected = target?.noirwallet;
  if (
    injected &&
    typeof injected === 'object' &&
    injected.zcash &&
    typeof injected.zcash.request === 'function'
  ) {
    return {
      detected: true,
      version: typeof injected.version === 'string' ? injected.version : null,
      provider: injected.zcash,
    };
  }
  return { detected: false, version: null, provider: null };
}

export interface ZeckoutPaymentReceipt {
  txid: string;
  chainId: ZcashChainId;
  amountZec: string;
  fundingSource: 'shielded';
}

export interface ZeckoutNoirClientOptions extends NoirZcashWalletAdapterOptions {
  /** Optional custom adapter (for tests or alternate ZcashWalletAdapter implementations). */
  adapter?: ZcashWalletAdapter;
  /** Optional wall-clock provider in unix seconds (defaults to live Date.now() / 1000). */
  nowSeconds?: () => number;
}

/**
 * High-level Zeckout payer client wrapping `@rhea-finance/zcash-wallet-adapter`'s
 * `NoirZcashWalletAdapter` with hard-locked pre-checkout enforcement, payload digest binding,
 * live wall-clock expiry verification (ZK-RT-03), and ZIP 321 fallback.
 */
export class ZeckoutNoirClient {
  readonly adapter: ZcashWalletAdapter;
  readonly expectedNetwork: ZcashNetwork;
  private readonly nowSeconds: () => number;

  constructor(options: ZeckoutNoirClientOptions = {}) {
    this.expectedNetwork = options.network ?? 'testnet';
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
    this.adapter =
      options.adapter ??
      new NoirZcashWalletAdapter({
        network: this.expectedNetwork,
        ...(options.provider ? { provider: options.provider } : {}),
        ...(options.window ? { window: options.window } : {}),
        ...(options.detectionTimeout !== undefined ? { detectionTimeout: options.detectionTimeout } : {}),
      });
  }

  get isConnected(): boolean {
    return this.adapter.isConnected;
  }

  get chainId(): ZcashChainId {
    return this.adapter.chainId;
  }

  get readyState(): WalletReadyState {
    return this.adapter.readyState;
  }

  get extensionVersion(): string | null {
    return this.adapter instanceof NoirZcashWalletAdapter ? this.adapter.extensionVersion : null;
  }

  async detect(): Promise<boolean> {
    return this.adapter.detect();
  }

  async connect(options?: ConnectOptions): Promise<ZcashConnection> {
    return this.adapter.connect(options);
  }

  async disconnect(): Promise<void> {
    return this.adapter.disconnect();
  }

  private assertVerifiedPayloadFresh(
    verification: CheckoutVerificationResult,
    payload: CheckoutPayload,
    actionLabel: string,
  ): void {
    if (!verification.payEnabled || !verification.ok || !verification.verifiedSnapshot) {
      const codes = verification.errors.map((e) => e.code).join(', ') || 'MISSING_VERIFIED_SNAPSHOT';
      throw new Error(`${actionLabel} blocked by pre-checkout verification: ${codes}`);
    }

    const snap = verification.verifiedSnapshot;
    const liveDigest = computeCheckoutPayloadDigest(payload);
    if (
      liveDigest !== snap.payloadDigest ||
      payload.orderId.toLowerCase() !== snap.orderId.toLowerCase() ||
      payload.receiverUa !== snap.receiverUa ||
      payload.zatoshi !== snap.zatoshi ||
      payload.memo !== snap.memo ||
      payload.zcashNetwork !== snap.zcashNetwork
    ) {
      throw new Error(
        `${actionLabel} blocked: payload does not match verified checkout snapshot (possible mutation or payload swap)`,
      );
    }

    const now = this.nowSeconds();
    if (!Number.isFinite(now) || now > snap.latestSafePayTime) {
      throw new Error(
        `${actionLabel} blocked: checkout expired (now=${now} > latestSafePayTime=${snap.latestSafePayTime})`,
      );
    }
  }

  /**
   * Sends a shielded ZEC payment via NoirWallet ONLY if pre-checkout verification succeeded
   * (`verification.payEnabled === true`), `payload` matches the immutable verified snapshot,
   * live wall-clock time is still <= `latestSafePayTime`, and the wallet is on the matching Zcash network.
   */
  async payVerifiedCheckout(
    verification: CheckoutVerificationResult,
    payload: CheckoutPayload,
  ): Promise<ZeckoutPaymentReceipt> {
    this.assertVerifiedPayloadFresh(verification, payload, 'Payment');

    const expectedChainId: ZcashChainId = `zcash:${this.expectedNetwork}`;
    if (payload.zcashNetwork !== this.expectedNetwork) {
      throw new Error(
        `Payload Zcash network (${payload.zcashNetwork}) does not match client network (${this.expectedNetwork})`,
      );
    }
    if (!this.adapter.isConnected) {
      throw new Error('NoirWallet is not connected; call connect() first');
    }
    if (this.adapter.chainId !== expectedChainId) {
      throw new Error(
        `Wallet network mismatch: expected ${expectedChainId}, wallet is on ${this.adapter.chainId}`,
      );
    }

    const amountZec = formatZatoshiAsZec(payload.zatoshi);
    const request: ZcashSendTransactionRequest = {
      to: payload.receiverUa,
      amount: amountZec,
      memo: payload.memo,
      fundingSource: 'shielded',
    };

    const txid = await this.adapter.signAndSendTransaction(request);
    return {
      txid,
      chainId: this.adapter.chainId,
      amountZec,
      fundingSource: 'shielded',
    };
  }

  /**
   * Builds a ZIP 321 fallback URI / QR payload for wallets without the NoirWallet browser adapter.
   * Enforces `verification.payEnabled === true`, payload digest binding, and live wall-clock freshness.
   */
  buildZip321Fallback(
    verification: CheckoutVerificationResult,
    payload: CheckoutPayload,
    label?: string,
  ): string {
    this.assertVerifiedPayloadFresh(verification, payload, 'ZIP 321 URI');

    const safeHint = label ?? `Zeckout order (pay before ${verification.latestSafePayTime} UTC, hint only)`;
    return buildZip321Uri({
      address: payload.receiverUa,
      zatoshi: payload.zatoshi,
      memo: payload.memo,
      label: safeHint,
    });
  }
}
