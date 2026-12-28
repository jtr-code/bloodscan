// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import {
  AGENCY_PRODUCT_TAG,
  CHECKOUT_INTEGRATION_ID,
  createAgencyCheckoutSession,
  createFulfilledSessionStore,
  processStripeWebhook,
  retrieveAndValidateAgencySession,
  signAgencyLicense,
  verifyAgencyLicense,
} from './stripeLicense';

describe('stripeLicense', () => {
  const secret = 'test_hmac_secret_do_not_use_in_prod';

  it('signs and verifies HMAC-SHA256 Agency Pass license tokens without truncating long session IDs', () => {
    const longSid = `cs_live_${'a'.repeat(62)}`;
    const token = signAgencyLicense(longSid, secret, 1_700_000_000);
    expect(token.startsWith('BSPRO.')).toBe(true);

    const ok = verifyAgencyLicense(token, secret);
    expect(ok).toEqual({
      valid: true,
      payload: { v: 1, tier: 'agency', sid: longSid, iat: 1_700_000_000 },
    });

    expect(verifyAgencyLicense(`${token}tampered`, secret)).toEqual({ valid: false });
    expect(verifyAgencyLicense(token, 'wrong_secret')).toEqual({ valid: false });
    expect(verifyAgencyLicense('invalid-token', secret)).toEqual({ valid: false });
    expect(verifyAgencyLicense(signAgencyLicense('bad-sid', secret, 100), secret)).toEqual({ valid: false });
    expect(verifyAgencyLicense(signAgencyLicense('cs_test_12345', secret, -5), secret)).toEqual({ valid: false });
    expect(verifyAgencyLicense('BSPRO.' + 'x'.repeat(520), secret)).toEqual({ valid: false });
  });

  it('creates dynamic Checkout Session with product metadata and no hardcoded payment_method_types', async () => {
    const createMock = vi.fn().mockResolvedValue({
      id: 'cs_test_abc',
      url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
    });
    const fakeStripe = { checkout: { sessions: { create: createMock } } } as unknown as Stripe;

    const result = await createAgencyCheckoutSession({
      stripe: fakeStripe,
      priceId: 'price_agency_49',
      originUrl: 'https://bloodscan.example/',
    });

    expect(result.url).toBe('https://checkout.stripe.com/c/pay/cs_test_abc');
    const [arg] = createMock.mock.calls[0];
    expect(arg).not.toHaveProperty('payment_method_types');
    expect(arg).toMatchObject({
      mode: 'payment',
      line_items: [{ price: 'price_agency_49', quantity: 1 }],
      metadata: { product: AGENCY_PRODUCT_TAG },
      integration_identifier: CHECKOUT_INTEGRATION_ID,
      success_url: 'https://bloodscan.example/?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://bloodscan.example/?checkout=cancelled',
    });
  });

  it('rejects paid Stripe sessions from unrelated products or mismatched prices/quantities', async () => {
    const makeStripeWithSession = (session: unknown) =>
      ({
        checkout: { sessions: { retrieve: vi.fn().mockResolvedValue(session) } },
      }) as unknown as Stripe;

    const wrongProduct = await retrieveAndValidateAgencySession(
      makeStripeWithSession({
        id: 'cs_other',
        payment_status: 'paid',
        mode: 'payment',
        metadata: { product: 'other_product' },
        line_items: { data: [{ price: { id: 'price_agency_49' }, quantity: 1 }] },
      }),
      'cs_other',
      'price_agency_49',
    );
    expect(wrongProduct.status).toBe('invalid');

    const wrongPrice = await retrieveAndValidateAgencySession(
      makeStripeWithSession({
        id: 'cs_wrong_price',
        payment_status: 'paid',
        mode: 'payment',
        metadata: { product: AGENCY_PRODUCT_TAG },
        line_items: { data: [{ price: { id: 'price_cheap_5' }, quantity: 1 }] },
      }),
      'cs_wrong_price',
      'price_agency_49',
    );
    expect(wrongPrice.status).toBe('invalid');

    const missingLineItems = await retrieveAndValidateAgencySession(
      makeStripeWithSession({
        id: 'cs_missing_items',
        payment_status: 'paid',
        mode: 'payment',
        metadata: { product: AGENCY_PRODUCT_TAG },
      }),
      'cs_missing_items',
      'price_agency_49',
    );
    expect(missingLineItems.status).toBe('invalid');

    const validPurchase = await retrieveAndValidateAgencySession(
      makeStripeWithSession({
        id: 'cs_ok',
        payment_status: 'paid',
        mode: 'payment',
        metadata: { product: AGENCY_PRODUCT_TAG },
        line_items: { data: [{ price: { id: 'price_agency_49' }, quantity: 1 }] },
      }),
      'cs_ok',
      'price_agency_49',
    );
    expect(validPurchase.status).toBe('paid');
  });

  it('verifies webhooks authoritatively (including expectedPriceId fail-closed) and handles async failures', async () => {
    const store = createFulfilledSessionStore();

    const makeWebhookStripe = (event: unknown, retrievedSession?: unknown) =>
      ({
        webhooks: {
          constructEvent: vi.fn().mockReturnValue(event),
        },
        checkout: {
          sessions: {
            retrieve: vi.fn().mockResolvedValue(retrievedSession),
          },
        },
      }) as unknown as Stripe;

    const unrelatedRes = await processStripeWebhook({
      stripe: makeWebhookStripe({
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_other', mode: 'payment', payment_status: 'paid', metadata: {} } },
      }),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      expectedPriceId: 'price_agency_49',
      store,
    });
    expect(unrelatedRes).toEqual({ handled: true, action: 'ignored', sessionId: 'cs_other' });
    expect(store.hasPaid('cs_other')).toBe(false);

    const wrongPriceWebhook = await processStripeWebhook({
      stripe: makeWebhookStripe(
        {
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_wrong_price',
              mode: 'payment',
              payment_status: 'paid',
              metadata: { product: AGENCY_PRODUCT_TAG },
            },
          },
        },
        {
          id: 'cs_wrong_price',
          mode: 'payment',
          payment_status: 'paid',
          metadata: { product: AGENCY_PRODUCT_TAG },
          line_items: { data: [{ price: { id: 'price_cheap_5' }, quantity: 1 }] },
        },
      ),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      expectedPriceId: 'price_agency_49',
      store,
    });
    expect(wrongPriceWebhook).toEqual({ handled: true, action: 'ignored', sessionId: 'cs_wrong_price' });
    expect(store.hasPaid('cs_wrong_price')).toBe(false);

    const pendingRes = await processStripeWebhook({
      stripe: makeWebhookStripe({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_pending',
            mode: 'payment',
            payment_status: 'unpaid',
            metadata: { product: AGENCY_PRODUCT_TAG },
          },
        },
      }),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      expectedPriceId: 'price_agency_49',
      store,
    });
    expect(pendingRes).toEqual({ handled: true, action: 'pending', sessionId: 'cs_pending' });
    expect(store.hasPaid('cs_pending')).toBe(false);

    const paidRes = await processStripeWebhook({
      stripe: makeWebhookStripe(
        {
          type: 'checkout.session.async_payment_succeeded',
          data: {
            object: {
              id: 'cs_paid_123',
              mode: 'payment',
              payment_status: 'paid',
              metadata: { product: AGENCY_PRODUCT_TAG },
            },
          },
        },
        {
          id: 'cs_paid_123',
          mode: 'payment',
          payment_status: 'paid',
          metadata: { product: AGENCY_PRODUCT_TAG },
          line_items: { data: [{ price: { id: 'price_agency_49' }, quantity: 1 }] },
        },
      ),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      expectedPriceId: 'price_agency_49',
      store,
    });
    expect(paidRes.action).toBe('fulfilled');
    expect(store.hasPaid('cs_paid_123')).toBe(true);
    if (paidRes.action === 'fulfilled') {
      expect(verifyAgencyLicense(paidRes.license, secret).valid).toBe(true);
    }

    const failedRes = await processStripeWebhook({
      stripe: makeWebhookStripe({
        type: 'checkout.session.async_payment_failed',
        data: { object: { id: 'cs_fail', payment_status: 'unpaid' } },
      }),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      store,
    });
    expect(failedRes).toEqual({ handled: true, action: 'failed', sessionId: 'cs_fail' });
  });
});
