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
   Set `PUBLIC_URL=https://<your-domain>` and store all secrets in your host's secret manager (Railway/Fly Secrets), never in `.env` or git.

## 2. Docker Container & Architecture

`Dockerfile` compiles the official Blood `v0.0.23` engine cleanly on Ubuntu 24.04 for either `linux/amd64` or `linux/arm64` (`TARGETARCH`), verifies the SHA-256 checksum of the release tarball, builds `web/dist` and `web/dist-server/prodServer.mjs`, and runs as non-root `USER node`:

```sh
docker build -t bloodscan-prod .
docker run --rm -p 8080:8080 bloodscan-prod
```

- Runtime defaults: `BLOODSCAN_ENABLE_LOCAL=0` (disables local filesystem scanning), `BLOODSCAN_TRUST_PROXY=1` (extracts client IP via `fly-client-ip` / `cf-connecting-ip` / rightmost `X-Forwarded-For` behind an appending reverse proxy).
- Health check endpoint: `GET /api/health` (verifies `bloodscan` actually executes on the host architecture — returns `200 { ok: true, engine: true }` or `503`).

## 3. Pre-Launch Verification Checklist

- [ ] `cd engine && blood test && blood check && blood lint` passes cleanly.
- [ ] `cd web && npm test && npm run build && npm audit` passes cleanly.
- [ ] `GET /api/health` returns `200` with `engine: true`.
- [ ] `POST /api/scan` returns `403` in public production (`BLOODSCAN_ENABLE_LOCAL=0`).
- [ ] Complete one sandbox purchase end-to-end, confirming only `metadata.product = "bloodscan_agency"` sessions issue `BSPRO.*` keys.
- [ ] Verify Privacy Policy, refund instructions, and support contact details are published before enabling live Stripe billing.
