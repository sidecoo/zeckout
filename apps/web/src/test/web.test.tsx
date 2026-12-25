import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { verifyCheckoutOrder } from '@zeckout/sdk';
import { App } from '../App.js';
import { CheckoutWidget } from '../components/CheckoutWidget.js';
import { WatcherOffLab } from '../components/WatcherOffLab.js';
import { JudgesPage } from '../judges/JudgesPage.js';
import { VerifyPage } from '../verify/VerifyPage.js';
import {
  buildSelectiveUivkAuditPackage,
  buildVerifyPageUrl,
  decodeReceiptFragment,
  parseReceiptJson,
  sanitizeCsvFormulaCell,
  serializeReceiptJson,
  serializeSelectiveAuditCsv,
  serializeSelectiveAuditJson,
} from '../lib/receipt.js';
import {
  applyTamperScenario,
  BSC_TESTNET_CHAIN_ID,
  buildOrderBundle,
  DAY1_NU8_FAUCET_TXID,
  STORE_PRODUCTS,
  ZECKOUT_ORDERS_TESTNET,
} from '../data/catalog.js';
import { registerZeckoutCheckoutElement } from '../element/ZeckoutCheckoutElement.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function mount(element: React.ReactElement): HTMLDivElement {
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  act(() => {
    mountedRoot!.render(element);
  });
  return mountedContainer;
}

async function flushEffects(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

afterEach(() => {
  if (mountedRoot) {
    act(() => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  if (mountedContainer) {
    mountedContainer.remove();
    mountedContainer = null;
  }
  document.body.innerHTML = '';
});

describe('Zeckout Web — Real @zeckout/sdk A3 Gate & Storefront Catalog', () => {
  it('verifies all 4 BSC catalog products (BEP-20, Native BNB, ERC-721 #0, 0-BNB Gas Funding) cleanly via @zeckout/sdk', async () => {
    const fixedNow = 1_799_990_000;
    expect(STORE_PRODUCTS).toHaveLength(4);

    for (const product of STORE_PRODUCTS) {
      const bundle = buildOrderBundle(product, { nowSeconds: fixedNow });
      const res = await verifyCheckoutOrder({
        payload: bundle.payload,
        onChain: bundle.onChain,
        expectedChainId: BSC_TESTNET_CHAIN_ID,
        expectedContractAddress: ZECKOUT_ORDERS_TESTNET,
        expectedZcashNetwork: 'testnet',
        nowSeconds: fixedNow,
        bscOpenFinalized: true,
        relayHealth: bundle.relayHealth,
        uivkDeriver: bundle.uivkDeriver,
      });
      expect(res.ok).toBe(true);
      expect(res.payEnabled).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.computedCommitment).toBe(bundle.onChain.receiverCommitment);
    }

    // Confirm ERC-721 tokenId == 0 and 0-BNB NativeBNB gas funding preset coverage
    const nft = STORE_PRODUCTS.find((p) => p.assetKind === 'Erc721');
    expect(nft?.amountOrTokenId).toBe(0n);
    const gasStarter = STORE_PRODUCTS.find((p) => p.id === 'zero-bnb-gas-starter');
    expect(gasStarter?.assetKind).toBe('Native');
    expect(gasStarter?.masked).toBe(true);
  });

  it('hard-locks Pay and ZIP 321 when lying merchant tampers UIVK, commitment, mask M, UA, or relay lag', async () => {
    const fixedNow = 1_799_990_000;
    const base = buildOrderBundle(STORE_PRODUCTS[0]!, { nowSeconds: fixedNow });

    const expectedByScenario = [
      ['tamper-uivk', 'UIVK_RECEIVER_MISMATCH'],
      ['tamper-commitment', 'COMMITMENT_MISMATCH'],
      ['tamper-mask', 'MASKED_AMOUNT_MISMATCH'],
      ['multi-receiver-ua', 'UA_NOT_ORCHARD_ONLY'],
      ['stale-relay', 'RELAY_LAGGING'],
    ] as const;

    for (const [scenario, expectedCode] of expectedByScenario) {
      const tampered = applyTamperScenario(base, scenario);
      const res = await verifyCheckoutOrder({
        payload: tampered.payload,
        onChain: tampered.onChain,
        expectedChainId: BSC_TESTNET_CHAIN_ID,
        expectedContractAddress: ZECKOUT_ORDERS_TESTNET,
        expectedZcashNetwork: 'testnet',
        nowSeconds: fixedNow,
        bscOpenFinalized: true,
        relayHealth: tampered.relayHealth,
        uivkDeriver: tampered.uivkDeriver,
      });
      expect(res.payEnabled).toBe(false);
      expect(res.errors.some((e) => e.code === expectedCode)).toBe(true);
    }
  });

  it('CheckoutWidget disables Pay with NoirWallet & hides ZIP 321 immediately when Simulate Lying Merchant is clicked', async () => {
    const container = mount(<CheckoutWidget productId="bep20-quota" nowSeconds={1_799_990_000} />);
    await flushEffects();

    const payBtn = container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement;
    expect(payBtn).toBeTruthy();
    expect(payBtn.disabled).toBe(false);
    expect(container.querySelector('[data-testid="zip321-uri"]')?.textContent).toMatch(/^zcash:utest1/);

    // Trigger one-click lying merchant UIVK tamper
    const tamperBtn = container.querySelector('[data-testid="tamper-tamper-uivk"]') as HTMLButtonElement;
    act(() => {
      tamperBtn.click();
    });
    await flushEffects();

    expect(payBtn.disabled).toBe(true);
    expect(container.querySelector('[data-testid="a3-status-badge"]')?.textContent).toContain('Hard-Locked');
    const alertText = container.querySelector('[data-testid="a3-lock-alert"]')?.textContent ?? '';
    expect(alertText).toContain('UIVK_RECEIVER_MISMATCH');
    expect(alertText).toContain('COMMITMENT_MISMATCH');
    expect(container.querySelector('[data-testid="zip321-panel"]')).toBeNull();
  });

  it('enforces NoirWallet network check and completes shielded payment on matching zcash:testnet', async () => {
    const container = mount(<CheckoutWidget productId="bep20-quota" nowSeconds={1_799_990_000} />);
    await flushEffects();

    // Switch NoirWallet to mainnet -> must reject testnet order
    const mainnetToggle = container.querySelector('[data-testid="wallet-net-mainnet"]') as HTMLButtonElement;
    act(() => {
      mainnetToggle.click();
    });
    const payBtn = container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement;
    act(() => {
      payBtn.click();
    });
    await flushEffects();

    expect(container.querySelector('[data-testid="payment-error"]')?.textContent).toMatch(/network/i);
    expect(container.querySelector('[data-testid="payment-receipt"]')).toBeNull();

    // Switch back to zcash:testnet -> succeeds via NoirZcashWalletAdapter
    const testnetToggle = container.querySelector('[data-testid="wallet-net-testnet"]') as HTMLButtonElement;
    act(() => {
      testnetToggle.click();
    });
    act(() => {
      payBtn.click();
    });
    await flushEffects();

    const receiptText = container.querySelector('[data-testid="payment-receipt"]')?.textContent ?? '';
    expect(receiptText).toContain('SIMULATED DEMO RECEIPT');
    expect(receiptText).toContain('shielded');
    expect(receiptText).toContain('0.125 TAZ');
    expect(receiptText).toContain(DAY1_NU8_FAUCET_TXID);
  });

  it('ZK-RT-03: CheckoutWidget re-reads live wall clock on Pay click and blocks expired checkout (TM A19)', async () => {
    let clock = 1_799_990_000;
    const container = mount(
      <CheckoutWidget
        productId="bep20-quota"
        nowProvider={() => clock}
        deadlineOffsetSeconds={1200}
      />,
    );
    await flushEffects();

    const payBtn = container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement;
    expect(payBtn.disabled).toBe(false);

    // Advance live clock past latestSafePayTime (1200 - 600 = 600s) before clicking Pay
    clock = 1_799_990_000 + 700;
    act(() => {
      payBtn.click();
    });
    await flushEffects();

    expect(container.querySelector('[data-testid="payment-receipt"]')).toBeNull();
    expect(container.querySelector('[data-testid="payment-error"]')?.textContent).toContain(
      'PAST_SAFE_PAY_TIME',
    );
    expect(payBtn.disabled).toBe(true);
  });
});

describe('Zeckout Web — <zeckout-checkout> Custom Element & Watcher-Off Lab', () => {
  it('registers <zeckout-checkout> custom element with Shadow DOM and emits zeckout:locked on tamper', async () => {
    registerZeckoutCheckoutElement();
    expect(customElements.get('zeckout-checkout')).toBeDefined();

    const events: string[] = [];
    const el = document.createElement('zeckout-checkout');
    el.setAttribute('product-id', 'bep20-quota');
    el.setAttribute('tamper', 'tamper-commitment');
    el.addEventListener('zeckout:locked', () => events.push('locked'));
    act(() => {
      document.body.appendChild(el);
    });

    await flushEffects(8);

    expect(el.shadowRoot).toBeTruthy();
    const shadowPayBtn = el.shadowRoot?.querySelector(
      '[data-testid="pay-noirwallet-btn"]',
    ) as HTMLButtonElement | null;
    expect(shadowPayBtn).toBeTruthy();
    expect(shadowPayBtn?.disabled).toBe(true);
    expect(events).toContain('locked');
  });

  it('switches across all 3 settlement trust modes (PayerEnforceable, ProofOnly, OpenerTrusted)', async () => {
    const container = mount(<CheckoutWidget productId="bep20-quota" nowSeconds={1_799_990_000} />);
    await flushEffects();

    const modeButtons = Array.from(container.querySelectorAll('.zk-mode-btn')) as HTMLButtonElement[];
    expect(modeButtons).toHaveLength(3);

    // ProofOnly
    act(() => {
      modeButtons[1]!.click();
    });
    await flushEffects();
    expect(container.querySelector('[data-testid="trust-mode-summary"]')?.textContent).toContain(
      'Proof-only',
    );
    expect((container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement).disabled).toBe(
      false,
    );

    // OpenerTrusted
    act(() => {
      modeButtons[2]!.click();
    });
    await flushEffects();
    expect(container.querySelector('[data-testid="trust-mode-summary"]')?.textContent).toContain(
      'Opener-trusted',
    );
    expect((container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('opens native <dialog> checkout modal for ERC-721 #0 and resets returnValue on close', async () => {
    const container = mount(<App />);
    await flushEffects(4);

    const openBtn = container.querySelector('[data-testid="checkout-btn-erc721-access-key"]') as HTMLButtonElement;
    expect(openBtn).toBeTruthy();
    act(() => {
      openBtn.click();
    });
    await flushEffects(4);

    const dialog = container.querySelector('dialog.checkout-dialog') as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('zeckout-checkout')?.getAttribute('product-id')).toBe('erc721-access-key');

    const closeBtn = dialog.querySelector('button') as HTMLButtonElement;
    act(() => {
      closeBtn.click();
    });
    await flushEffects(2);
    expect(dialog.open).toBe(false);
    expect(dialog.returnValue).toBe('');
  });

  it('Watcher-Off Lab switches between Watcher Online and Killed, blocks seller refund(), and settles via Groth16', async () => {
    const container = mount(<WatcherOffLab />);
    await flushEffects(2);

    // Defaults to Killed mode at Pending state
    expect(container.querySelector('[data-testid="watcher-status-badge"]')?.textContent).toContain('KILLED');
    expect(container.querySelector('[data-testid="lab-contract-state"]')?.textContent).toBe('Pending');

    // Attempt seller refund while Pending -> reverts SettlementIsPending
    const refundBtn = container.querySelector('[data-testid="simulate-refund-btn"]') as HTMLButtonElement;
    act(() => {
      refundBtn.click();
    });
    expect(container.querySelector('[data-testid="refund-revert-msg"]')?.textContent).toContain(
      'SettlementIsPending',
    );

    // Advance to finalize -> Settled(PaymentProven)
    const advanceBtn = container.querySelector('[data-testid="lab-advance-btn"]') as HTMLButtonElement;
    act(() => {
      advanceBtn.click();
    });
    expect(container.querySelector('[data-testid="lab-contract-state"]')?.textContent).toBe(
      'Settled(PaymentProven)',
    );

    // Switch to Watcher Online -> Settled(ReceiverReleased)
    const onlineBtn = container.querySelector('[data-testid="watcher-online-btn"]') as HTMLButtonElement;
    act(() => {
      onlineBtn.click();
    });
    expect(container.querySelector('[data-testid="lab-contract-state"]')?.textContent).toBe(
      'Settled(ReceiverReleased)',
    );
    expect(container.textContent).toContain('349,890 gas');
    expect(container.textContent).toContain('4,398 gas');
    expect(container.textContent).toContain('48,954 gas');

    // ZK-RT-08: verify corrected prove(orderId, journal, seal) signature & ProofWindowOpen error
    const killBtn = container.querySelector('[data-testid="watcher-kill-btn"]') as HTMLButtonElement;
    act(() => {
      killBtn.click();
    });
    expect(container.textContent).toContain('ZeckoutOrders.prove(orderId, journal, seal)');
    expect(container.textContent).toContain('live NU8 Chain 97');
    expect(container.querySelector('[data-testid="live-chain97-lab"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="bsc-verification-comparison"]')).toBeTruthy();

    const resetBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Reset');
    act(() => {
      resetBtn?.click();
    });
    act(() => {
      refundBtn.click();
    });
    expect(container.querySelector('[data-testid="refund-revert-msg"]')?.textContent).toContain(
      'ProofWindowOpen(orderId, lastProofTime)',
    );
  });

  it('renders full App with Privacy Inspector leak stats, visibility.json, 8-line embed snippet, and Day-1 txid', async () => {
    const container = mount(<App />);
    await flushEffects(4);

    // Switch to Leak Data tab to assert measured Binance-Peg ZEC figures
    const leakTab = container.querySelector('[data-testid="privacy-tab-leak"]') as HTMLButtonElement;
    act(() => {
      leakTab.click();
    });

    const text = container.textContent ?? '';
    expect(text).toContain('499,999');
    expect(text).toContain('138,408 ZEC');
    expect(text).toContain('6,778');
    expect(text).toContain('5,671');
    expect(text).toContain('92 other BEP-20 tokens');
    expect(text).toContain(DAY1_NU8_FAUCET_TXID);

    const snippet = container.querySelector('[data-testid="embed-snippet"]')?.textContent ?? '';
    expect(snippet.trim().split('\n')).toHaveLength(8);
    expect(snippet).toContain('<zeckout-checkout');
    expect(text).not.toContain('All Gates Green');
    expect(text).toContain('NU8 Groth16 3.1.0 Live on Chain 97');
  });

  it('v2 buyer receipt (.zeckout-receipt.json & verify.html# fragment) round-trips cleanly and VerifyPage validates via real WASM UIVK', async () => {
    const bundle = buildOrderBundle(STORE_PRODUCTS[0]!, { nowSeconds: 1_799_990_000 });
    const jsonText = serializeReceiptJson(bundle.payload);
    const decodedJson = parseReceiptJson(jsonText);
    expect(decodedJson.orderId).toBe(bundle.payload.orderId);
    expect(decodedJson.uivk).toBe(bundle.payload.uivk);
    expect(decodedJson.zatoshiOrMask).toBe(bundle.payload.zatoshiOrMask);

    const url = buildVerifyPageUrl(bundle.payload);
    expect(url.startsWith('https://zeckout.sidecoo.com/verify.html#')).toBe(true);
    const hash = url.slice(url.indexOf('#'));
    const decodedFrag = decodeReceiptFragment(hash);
    expect(decodedFrag.receiverUa).toBe(bundle.payload.receiverUa);
    expect(decodedFrag.saltHex).toBe(bundle.payload.saltHex);

    // Mount standalone VerifyPage with fragment set -> verifies Pallas UIVK via real orchard 0.17 WASM
    // Stub external BSC RPC fetch so CI does not depend on live testnet RPC latency inside this unit test
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'offline test stub' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    try {
      window.location.hash = hash;
      const container = mount(<VerifyPage />);
      await flushEffects(12);
      expect(container.textContent).toContain(bundle.payload.orderId.slice(0, 14));
      expect(container.textContent).toContain('MATCH (Pallas)');
    } finally {
      globalThis.fetch = origFetch;
      window.location.hash = '';
    }
  });

  it('v4 upgrades: CheckoutWidget uses adapter 0.2.14, detects real window.noirwallet.zcash, renders ZIP-316 sanitizer & updated rival comparison incl. Zelay', async () => {
    const container = mount(
      <CheckoutWidget
        productId="zero-bnb-gas-starter"
        initialTamper="multi-receiver-ua"
        nowSeconds={1_799_990_000}
      />,
    );
    await flushEffects(8);

    expect(container.textContent).toContain('0.2.14');
    const preview = container.querySelector('[data-testid="zip316-strip-preview"]')?.textContent ?? '';
    expect(preview).toContain('ZIP 316 Transparent-Receiver Sanitizer');
    expect(preview).toContain('utest1');
    expect((container.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement).disabled).toBe(
      true,
    );

    // Simulate injected NoirWallet v2.3.1 Chrome extension (window.noirwallet.zcash)
    const sentRequests: unknown[] = [];
    (window as unknown as { noirwallet?: unknown }).noirwallet = {
      isNoirWallet: true,
      version: '2.3.1',
      zcash: {
        request: async ({ method, params }: { method: string; params?: readonly unknown[] }) => {
          if (method === 'zcash_requestAccounts' || method === 'zcash_getAccounts') {
            return { transparent: 'tmRealTestnet', shielded: 'utest1realnoirwalletshielded' };
          }
          if (method === 'zcash_sendTransaction') {
            sentRequests.push(params?.[0]);
            return 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
          }
          return undefined;
        },
        on: () => {},
        removeListener: () => {},
      },
    };
    try {
      const extContainer = mount(
        <CheckoutWidget productId="zero-bnb-gas-starter" nowSeconds={1_799_990_000} />,
      );
      await flushEffects(8);
      expect(extContainer.querySelector('[data-testid="noirwallet-adapter-status"]')?.textContent).toContain(
        'Extension v2.3.1 detected',
      );
      const payBtn = extContainer.querySelector('[data-testid="pay-noirwallet-btn"]') as HTMLButtonElement;
      act(() => {
        payBtn.click();
      });
      await flushEffects(8);
      const receiptText = extContainer.querySelector('[data-testid="payment-receipt"]')?.textContent ?? '';
      expect(receiptText).toContain('Shielded Payment Submitted via NoirZcashWalletAdapter');
      expect(receiptText).not.toContain('SIMULATED DEMO RECEIPT');
      expect(sentRequests).toHaveLength(1);
    } finally {
      delete (window as unknown as { noirwallet?: unknown }).noirwallet;
    }

    const labContainer = mount(<WatcherOffLab />);
    await flushEffects(2);
    expect(labContainer.querySelector('[data-testid="zero-indexer-panel"]')).toBeTruthy();
    expect(labContainer.querySelector('[data-testid="zero-source-dual"]')).toBeTruthy();
    expect(labContainer.querySelector('[data-testid="zero-source-zero-zec-rocks"]')).toBeTruthy();
    expect(labContainer.querySelector('[data-testid="zero-source-shield-fastz-cash"]')).toBeTruthy();
    expect(labContainer.textContent).toContain('ZeckoutPayable.sol');
    expect(labContainer.textContent).toContain('Zelay');
    expect(labContainer.textContent).toContain('Tearoff');
    expect(labContainer.textContent).toContain('Payhatch');
    expect(labContainer.textContent).toContain('NoirRail');
  });

  it('renders dedicated /judges desk with interactive Try to Trace Order #1 privacy check and plain-text /llms.txt', async () => {
    const container = mount(<JudgesPage />);
    await flushEffects(4);

    expect(container.querySelector('[data-testid="judge-verify-cmd"]')?.textContent).toContain(
      'npm run verify:live',
    );
    expect(container.querySelector('[data-testid="try-to-trace-section"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="order1-masked-value"]')?.textContent).toBe(
      '12259966637501236319',
    );

    const presetBtn = container.querySelector('[data-testid="trace-preset-42.5"]') as HTMLButtonElement;
    act(() => {
      presetBtn.click();
    });
    const guessOutput = container.querySelector('[data-testid="trace-guess-output"]')?.textContent ?? '';
    expect(guessOutput).toContain('42.5 TAZ');
    expect(guessOutput).toContain('12259966637501236319');

    // Verify public/llms.txt exists as real plain text (not SPA HTML)
    const llmsPath = path.resolve(__dirname, '../../public/llms.txt');
    const llmsContent = fs.readFileSync(llmsPath, 'utf8');
    expect(llmsContent.startsWith('# Zeckout')).toBe(true);
    expect(llmsContent).not.toMatch(/<!doctype html/i);
    expect(llmsContent).toContain('Zelay');
    expect(llmsContent).toContain('0.2.14');
    expect(llmsContent).toContain('ShieldedPaymentVerifier.sol');
    expect(llmsContent).not.toMatch(/zero bits leaked|zero leaks/i);
  });

  it('v5 upgrades: /judges renders 1-click Run All, 15s Order #1 replay, Chain-56 slot & VerifyPage exports Formula-Safe UIVK audit CSV/JSON', async () => {
    // 1. Formula-injection neutralization unit checks (CWE-1236)
    expect(sanitizeCsvFormulaCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(sanitizeCsvFormulaCell('+1+1')).toBe(`'+1+1`);
    expect(sanitizeCsvFormulaCell('-2+3')).toBe(`'-2+3`);
    expect(sanitizeCsvFormulaCell('@SUM(A1:A2)')).toBe(`'@SUM(A1:A2)`);
    expect(sanitizeCsvFormulaCell('  =HYPERLINK("http://evil")')).toBe(`"'  =HYPERLINK(""http://evil"")"`);
    expect(sanitizeCsvFormulaCell('\t=1+1')).toBe(`'\t=1+1`);
    expect(sanitizeCsvFormulaCell('plain-safe-memo')).toBe('plain-safe-memo');

    // 2. Selective single-order UIVK audit package JSON + CSV round-trip
    const bundle = buildOrderBundle(STORE_PRODUCTS[0]!, { nowSeconds: 1_799_990_000 });
    const maliciousMemoPayload = { ...bundle.payload, memo: '=HYPERLINK("https://evil.test","claim")' };
    const auditPkg = buildSelectiveUivkAuditPackage(maliciousMemoPayload, {
      paymentRef: '0x' + 'aa'.repeat(32),
      receiverCommitment: '0x' + 'bb'.repeat(32),
      uivkPallasMatch: true,
      onChainStatus: 'Settled(PaymentProven)',
      exportedAtUtc: '2026-12-26T00:00:00.000Z',
    });
    const auditJson = serializeSelectiveAuditJson(auditPkg);
    expect(JSON.parse(auditJson).scope).toBe('single-order-isolated-zip32-uivk');
    const auditCsv = serializeSelectiveAuditCsv(auditPkg);
    expect(auditCsv).toContain(`"'=HYPERLINK(""https://evil.test"",""claim"")"`);
    expect(auditCsv).toContain(bundle.payload.uivk ?? '');

    // 3. /judges 1-click Run All button, 15s replay stepping, and Chain-56 light client slot
    const judgesEl = mount(<JudgesPage />);
    await flushEffects(4);
    expect(judgesEl.querySelector('[data-testid="judge-run-all-btn"]')).toBeTruthy();
    expect(judgesEl.querySelector('[data-testid="order1-replay-section"]')).toBeTruthy();
    expect(judgesEl.querySelector('[data-testid="mainnet-lightclient-panel"]')).toBeTruthy();
    expect(judgesEl.textContent).toContain('ShieldedPaymentVerifier.sol');

    const step4Btn = judgesEl.querySelector('[data-testid="replay-step-btn-4"]') as HTMLButtonElement;
    act(() => {
      step4Btn.click();
    });
    expect(judgesEl.querySelector('[data-testid="replay-active-card"]')?.textContent).toContain(
      'Settled(PaymentProven)',
    );

    // 4. VerifyPage renders selective UIVK export buttons
    const url = buildVerifyPageUrl(bundle.payload);
    const hash = url.slice(url.indexOf('#'));
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'offline stub' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    try {
      window.location.hash = hash;
      const verifyEl = mount(<VerifyPage />);
      await flushEffects(12);
      expect(verifyEl.querySelector('[data-testid="export-audit-json-btn"]')).toBeTruthy();
      expect(verifyEl.querySelector('[data-testid="export-audit-csv-btn"]')).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      window.location.hash = '';
    }
  });
});

describe('Zeckout Web — Zero External CDN & Zero AI Slop Hygiene Gate', () => {
  const webRoot = path.resolve(__dirname, '../..');

  function collectFiles(dir: string, exts: string[]): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'test') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectFiles(full, exts));
      } else if (exts.some((ext) => entry.name.endsWith(ext))) {
        out.push(full);
      }
    }
    return out;
  }

  it('contains zero external CDN scripts, stylesheets, or Google Fonts references', () => {
    const files = [
      path.join(webRoot, 'index.html'),
      ...collectFiles(path.join(webRoot, 'src'), ['.ts', '.tsx', '.css']),
    ];
    const forbiddenCdn = [
      /fonts\.googleapis\.com/i,
      /fonts\.gstatic\.com/i,
      /unpkg\.com/i,
      /cdn\.jsdelivr\.net/i,
      /cdnjs\.cloudflare\.com/i,
      /tailwindcss\.com/i,
      /<link[^>]+href=["']https?:/i,
      /@import\s+url\(["']?https?:/i,
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of forbiddenCdn) {
        expect(content, `${path.basename(file)} matched forbidden CDN pattern ${pattern}`).not.toMatch(
          pattern,
        );
      }
    }
  });

  it('contains zero AI buzzword slop or AI attribution markers in UI copy', () => {
    const files = [
      path.join(webRoot, 'index.html'),
      ...collectFiles(path.join(webRoot, 'src'), ['.ts', '.tsx']),
    ];
    const bannedPhrases = [
      /\brevolutionary\b/i,
      /\bseamless(?:ly)?\b/i,
      /\bgame-?changer\b/i,
      /\bunleash\b/i,
      /\bempower(?:ing|s)?\b/i,
      /\bdelve\b/i,
      /\bcutting-edge\b/i,
      /\bnext-generation\b/i,
      /Co-Authored-By/i,
      /Generated by/i,
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of bannedPhrases) {
        expect(content, `${path.basename(file)} matched banned phrase ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
