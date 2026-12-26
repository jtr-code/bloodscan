# BloodScan Production Launch & Stripe Setup Guide

## 1. Stripe Setup (Sandbox First, Then Live)

Follow least-privilege key management — use a restricted key (`rk_`) scoped to Checkout Sessions instead of a full-access `sk_` key.

1. Create an isolated Stripe Sandbox (no registration needed for test mode):
   ```sh
   stripe sandbox create --from-git
   ```
2. Create a **$49 one-time** Product + Price in Stripe Workbench/Dashboard and copy its `price_...` ID (`STRIPE_PRICE_ID`).
3. Create a restricted secret key (`rk_test_...` for staging, `rk_live_...` for production) with Checkout Sessions read/write access (`STRIPE_SECRET_KEY`).
4. Configure a Stripe Webhook pointing to `https://<your-domain>/api/stripe/webhook` subscribed to:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   Copy the signing secret (`whsec_...`) to `STRIPE_WEBHOOK_SECRET`.
5. Generate an HMAC license signing key:
   ```sh
   openssl rand -hex 32
   ```
   Store all secrets in your host's encrypted secret manager (Railway/Fly Secrets), never in git.

## 2. Linux Binary & Container Build

Because `engine/bloodscan` on macOS is compiled for Mach-O, build a Linux target binary before deploying the Docker image:

```sh
cd engine
blood build --release --target x86_64-unknown-linux-gnu -o bloodscan
```

Then deploy the root `Dockerfile` on Railway or Fly.io (`1 GB` RAM recommended):

- `BLOODSCAN_ENABLE_LOCAL=0` (disables local filesystem scanning; exposes public GitHub mode only)
- `BLOODSCAN_TRUST_PROXY=1` (enables proxy IP extraction for `/api/scan-github` rate limiting)
- Health check endpoint: `GET /api/health` (`200 { ok: true, engine: true }`)

## 3. Pre-Launch Verification Checklist

- [ ] `cd web && npm test && npm run build && npm audit` passes with 0 vulnerabilities.
- [ ] `GET /api/health` returns `200` with `engine: true`.
- [ ] `POST /api/scan` returns `403` in public production (`BLOODSCAN_ENABLE_LOCAL=0`).
- [ ] Complete one $0/$49 sandbox test purchase end-to-end and verify `BSPRO....` license issuance and white-label PDF export.
- [ ] Verify `Zero-Retention Privacy Policy & Terms` reflects live host domain and billing contact.
