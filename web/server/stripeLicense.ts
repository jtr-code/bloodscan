import crypto from 'node:crypto';
import Stripe from 'stripe';

export const STRIPE_API_VERSION = '2026-12-16.endive' as Stripe.LatestApiVersion;
export const CHECKOUT_INTEGRATION_ID = 'bloodscan_agency_pass_k9m2x7pq';
const LICENSE_PREFIX = 'BSPRO';

export interface LicensePayload {
  v: 1;
  tier: 'agency';
  sid: string;
  iat: number;
}

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
  });
}

function hmacDigest(body: string, secret: string): Buffer {
  return crypto.createHmac('sha256', secret).update(body, 'utf8').digest();
}

export function signAgencyLicense(sessionId: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const payload: LicensePayload = {
    v: 1,
    tier: 'agency',
    sid: sessionId.slice(0, 64),
    iat: nowSec,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacDigest(encoded, secret).toString('base64url');
  return `${LICENSE_PREFIX}.${encoded}.${sig}`;
}

export function verifyAgencyLicense(token: unknown, secret: string): { valid: true; payload: LicensePayload } | { valid: false } {
  if (typeof token !== 'string' || !secret) return { valid: false };
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return { valid: false };

  const [, encoded, sigStr] = parts;
  if (!encoded || !sigStr) return { valid: false };

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigStr, 'base64url');
  } catch {
    return { valid: false };
  }

  const expectedSig = hmacDigest(encoded, secret);
  if (providedSig.length !== expectedSig.length) return { valid: false };
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) return { valid: false };

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<LicensePayload>;
    if (parsed.v !== 1 || parsed.tier !== 'agency' || typeof parsed.sid !== 'string' || typeof parsed.iat !== 'number') {
      return { valid: false };
    }
    return { valid: true, payload: parsed as LicensePayload };
  } catch {
    return { valid: false };
  }
}

export interface FulfilledSessionStore {
  markPaid: (sessionId: string) => void;
  hasPaid: (sessionId: string) => boolean;
}

export function createFulfilledSessionStore(maxEntries = 5000): FulfilledSessionStore {
  const paid = new Set<string>();
  return {
    markPaid(sessionId: string) {
      if (paid.has(sessionId)) return;
      if (paid.size >= maxEntries) {
        const oldest = paid.values().next().value;
        if (oldest !== undefined) paid.delete(oldest);
      }
      paid.add(sessionId);
    },
    hasPaid(sessionId: string) {
      return paid.has(sessionId);
    },
  };
}

export async function createAgencyCheckoutSession(opts: {
  stripe: Stripe;
  priceId: string;
  originUrl: string;
}): Promise<{ id: string; url: string }> {
  const createParams: Stripe.Checkout.SessionCreateParams & { integration_identifier?: string } = {
    mode: 'payment',
    line_items: [{ price: opts.priceId, quantity: 1 }],
    success_url: `${opts.originUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${opts.originUrl}/?checkout=cancelled`,
    integration_identifier: CHECKOUT_INTEGRATION_ID,
  };

  const session = await opts.stripe.checkout.sessions.create(createParams);
  if (!session.url) {
    throw new Error('Stripe Checkout session did not return a hosted redirect URL.');
  }
  return { id: session.id, url: session.url };
}

export type WebhookResult =
  | { handled: true; action: 'fulfilled'; sessionId: string; license: string }
  | { handled: true; action: 'pending' | 'failed' | 'ignored'; sessionId?: string };

export function processStripeWebhook(opts: {
  stripe: Stripe;
  rawBody: Buffer;
  signature: string;
  webhookSecret: string;
  licenseSecret: string;
  store: FulfilledSessionStore;
}): WebhookResult {
  const event = opts.stripe.webhooks.constructEvent(opts.rawBody, opts.signature, opts.webhookSecret);

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== 'paid') {
      return { handled: true, action: 'pending', sessionId: session.id };
    }
    opts.store.markPaid(session.id);
    const license = signAgencyLicense(session.id, opts.licenseSecret);
    return { handled: true, action: 'fulfilled', sessionId: session.id, license };
  }

  if (event.type === 'checkout.session.async_payment_failed') {
    const session = event.data.object as Stripe.Checkout.Session;
    return { handled: true, action: 'failed', sessionId: session.id };
  }

  return { handled: true, action: 'ignored' };
}
