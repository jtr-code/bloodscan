# BloodScan Production Launch & Stripe Setup Guide

## 1. Stripe Setup (Sandbox First, Then Live)

Follow least-privilege key management — use a restricted key (`rk_`) scoped to Checkout Sessions instead of a full-access `sk_` key.

1. Create an isolated Stripe Sandbox (no registration needed for test mode):
   ```sh
   stripe sandbox create --from-git
   ```
2. Create a **$49 one-time** Product + Price in Stripe Workbench/Dashboard and copy its `price_...` ID (`STRIPE_PRICE_ID`).
3. Create a restricted secret key (`rk_test_...` for staging, `rk_live_...` for production) with **Checkout Sessions: Write**, **Prices: Read**, and **Products: Read** permissions (`STRIPE_SECRET_KEY`).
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
6. Configure license email delivery & refund contact (recommended before live billing):
   - `RESEND_API_KEY` + `BLOODSCAN_EMAIL_FROM` — emails the `BSPRO.*` license key directly to the buyer's Stripe Checkout email on `checkout.session.completed` (even if they close the tab before returning).
   - `BLOODSCAN_SUPPORT_EMAIL` — surfaced inside the Export Modal and Privacy/Refund footer.
   - Manual backup script if an email bounces:
     ```sh
     STRIPE_SECRET_KEY=... BLOODSCAN_LICENSE_SECRET=... node web/scripts/issue-license.mjs cs_live_...
     ```

## 2. Hosting & Container Architecture

`Dockerfile` compiles the official Blood `v0.0.23` engine cleanly on Ubuntu 24.04 for either `linux/amd64` or `linux/arm64` (`TARGETARCH`), verifies the SHA-256 checksum of the release tarball, builds `web/dist` and `web/dist-server/prodServer.mjs`, and runs as non-root `USER node`:

```sh
docker build -t bloodscan-prod .
docker run --rm -p 8080:8080 \
  -e PUBLIC_URL=http://127.0.0.1:8080 \
  -e STRIPE_SECRET_KEY=rk_test_... \
  -e STRIPE_PRICE_ID=price_... \
  -e STRIPE_WEBHOOK_SECRET=whsec_... \
  -e BLOODSCAN_LICENSE_SECRET=... \
  bloodscan-prod
```

- **Fly.io / Railway quick deploy:**
  - Fly.io (`fly launch --no-deploy`, set secrets with `fly secrets set ...`, set `BLOODSCAN_CLIENT_IP_HEADER=fly-client-ip`, allocate >= 1 GB RAM, then `fly deploy`).
  - Railway (connect repo `jtr-code/bloodscan`, select `Dockerfile` build, add variables from `.env.example`, deploy).
- Runtime defaults: `BLOODSCAN_ENABLE_LOCAL=0` (disables local filesystem scanning), `BLOODSCAN_TRUST_PROXY=1` (reads `BLOODSCAN_CLIENT_IP_HEADER` if configured behind a rewriting edge, otherwise rightmost `X-Forwarded-For`).
- Health check endpoint: `GET /api/health` (runs a real fixture scan with `bloodscan` on the host architecture — returns `200 { ok: true, engine: true }` or `503`).

## 3. Pre-Launch Verification Checklist

- [ ] `cd engine && blood test && blood check && blood lint && blood build --release -o bloodscan` passes cleanly.
- [ ] `cd web && npm test && npm run build && npm audit` passes cleanly.
- [ ] `GET /api/health` returns `200` with `engine: true`.
- [ ] `POST /api/scan` returns `403` in public production (`BLOODSCAN_ENABLE_LOCAL=0`).
- [ ] Complete one Stripe Sandbox purchase end-to-end, confirming only `metadata.product = "bloodscan_agency"` + matching `STRIPE_PRICE_ID` sessions issue `BSPRO.*` keys and deliver the key email.
- [ ] Confirm `BLOODSCAN_SUPPORT_EMAIL` and Privacy Policy / 14-day refund terms are live before switching from `rk_test_` to `rk_live_`.
