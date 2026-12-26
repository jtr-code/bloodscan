// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import {
  CHECKOUT_INTEGRATION_ID,
  createAgencyCheckoutSession,
  createFulfilledSessionStore,
  processStripeWebhook,
  signAgencyLicense,
  verifyAgencyLicense,
} from './stripeLicense';

describe('stripeLicense', () => {
  const secret = 'test_hmac_secret_do_not_use_in_prod';

  it('signs and verifies HMAC-SHA256 Agency Pass license tokens cleanly', () => {
    const token = signAgencyLicense('cs_test_12345', secret, 1_700_000_000);
    expect(token.startsWith('BSPRO.')).toBe(true);

    const ok = verifyAgencyLicense(token, secret);
    expect(ok).toEqual({
      valid: true,
      payload: { v: 1, tier: 'agency', sid: 'cs_test_12345', iat: 1_700_000_000 },
    });

    expect(verifyAgencyLicense(`${token}tampered`, secret)).toEqual({ valid: false });
    expect(verifyAgencyLicense(token, 'wrong_secret')).toEqual({ valid: false });
    expect(verifyAgencyLicense('invalid-token', secret)).toEqual({ valid: false });
  });

  it('creates dynamic Checkout Session without hardcoded payment_method_types', async () => {
    const createMock = vi.fn().mockResolvedValue({
      id: 'cs_test_abc',
      url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
    });
    const fakeStripe = { checkout: { sessions: { create: createMock } } } as unknown as Stripe;

    const result = await createAgencyCheckoutSession({
      stripe: fakeStripe,
      priceId: 'price_agency_49',
      originUrl: 'https://bloodscan.example',
    });

    expect(result.url).toBe('https://checkout.stripe.com/c/pay/cs_test_abc');
    const [arg] = createMock.mock.calls[0];
    expect(arg).not.toHaveProperty('payment_method_types');
    expect(arg).toMatchObject({
      mode: 'payment',
      line_items: [{ price: 'price_agency_49', quantity: 1 }],
      integration_identifier: CHECKOUT_INTEGRATION_ID,
      success_url: 'https://bloodscan.example/?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://bloodscan.example/?checkout=cancelled',
    });
  });

  it('verifies webhooks, gates fulfillment on payment_status=paid, and handles async failures', () => {
    const store = createFulfilledSessionStore();

    const makeWebhookStripe = (event: unknown) =>
      ({
        webhooks: {
          constructEvent: vi.fn().mockReturnValue(event),
        },
      }) as unknown as Stripe;

    const pendingRes = processStripeWebhook({
      stripe: makeWebhookStripe({
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_pending', payment_status: 'unpaid' } },
      }),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      store,
    });
    expect(pendingRes).toEqual({ handled: true, action: 'pending', sessionId: 'cs_pending' });
    expect(store.hasPaid('cs_pending')).toBe(false);

    const paidRes = processStripeWebhook({
      stripe: makeWebhookStripe({
        type: 'checkout.session.async_payment_succeeded',
        data: { object: { id: 'cs_paid', payment_status: 'paid' } },
      }),
      rawBody: Buffer.from('{}'),
      signature: 'sig',
      webhookSecret: 'whsec_test',
      licenseSecret: secret,
      store,
    });
    expect(paidRes.action).toBe('fulfilled');
    expect(store.hasPaid('cs_paid')).toBe(true);
    if (paidRes.action === 'fulfilled') {
      expect(verifyAgencyLicense(paidRes.license, secret).valid).toBe(true);
    }

    const failedRes = processStripeWebhook({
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
