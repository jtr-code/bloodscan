// Support tool: node web/scripts/issue-license.mjs cs_live_...
// Re-issues a key for a verified Agency Pass Checkout Session.
import crypto from 'node:crypto';
import Stripe from 'stripe';

const [sessionId] = process.argv.slice(2);
const { STRIPE_SECRET_KEY, BLOODSCAN_LICENSE_SECRET, STRIPE_PRICE_ID } = process.env;
if (!sessionId || !STRIPE_SECRET_KEY || !BLOODSCAN_LICENSE_SECRET) {
  console.error('Usage: STRIPE_SECRET_KEY=... BLOODSCAN_LICENSE_SECRET=... node web/scripts/issue-license.mjs <session_id>');
  process.exit(1);
}

const stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2026-12-16.endive' });
const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items'] });

if (
  session.payment_status !== 'paid' ||
  session.mode !== 'payment' ||
  session.metadata?.product !== 'bloodscan_agency' ||
  (STRIPE_PRICE_ID &&
    (session.line_items?.data.length !== 1 ||
      session.line_items.data[0]?.price?.id !== STRIPE_PRICE_ID ||
      session.line_items.data[0]?.quantity !== 1))
) {
  console.error('Not a valid paid Agency Pass Checkout session.');
  process.exit(1);
}

const body = Buffer.from(
  JSON.stringify({ v: 1, tier: 'agency', sid: session.id, iat: Math.floor(Date.now() / 1000) }),
).toString('base64url');
const sig = crypto.createHmac('sha256', BLOODSCAN_LICENSE_SECRET).update(body).digest('base64url');
console.log(`BSPRO.${body}.${sig}`);
