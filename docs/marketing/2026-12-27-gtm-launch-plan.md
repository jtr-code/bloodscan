# BloodScan GTM & Launch Plan (Plan A)

**Goal:** Launch BloodScan as a free public GitHub repo grader + paid **$49 Agency Audit Report** as fast as possible with minimal compliance overhead.

## 1. SLC Readiness Gate (`launch` skill)
- **Simple:** Scans a public GitHub URL or local folder and outputs a Repo Health Score, broken Markdown links, tech debt markers, and file breakdown.
- **Lovable:** Millisecond Blood engine speed, crisp diagnostic UI, one-click copyable `file:line` references, and client-ready HTML/PDF export.
- **Complete:** Public scan + Health Score + Exportable Report + Stripe Checkout upgrade path + privacy/zero-retention guarantee.

## 2. Acquisition Funnel (`free-tools` + `paywalls`)
1. **Free Hook:** Anyone pastes a public `https://github.com/owner/repo` URL with zero signup and gets the live scan in seconds.
2. **Value Before Ask:** User sees broken links, debt markers, and Health Score immediately.
3. **Natural Upgrade Moment:** Clicking **"Export Client Audit (PDF / HTML)"** opens a preview + **$49 Agency Pass** option (with *"Download Markdown Free"* always available).

## 3. ORB Launch Channels (`launch` skill)
- **Owned:** Landing page (`bloodscan` web app) + email waitlist / buyer receipt list via Stripe Checkout.
- **Rented (Pick 2):**
  1. **X / Twitter & Hacker News (Show HN):** Post a real teardown of 3 popular open-source repos' broken README links and oldest `FIXME`s found in milliseconds using Blood + React.
  2. **Freelancer / Agency communities (Indie Hackers, Reddit `r/freelance`, `r/webdev`):** Share a free pre-handover checklist tool for client codebases.
- **Borrowed:** Offer free codebase health audits to developer newsletter writers or agency podcasts in exchange for a shoutout.

## 4. Production Deployment Steps (`shipping-and-launch` + `stripe-best-practices` + `gdpr-data-handling`)
1. **Payments:** Create a Stripe Sandbox (`stripe sandbox create`), configure a **$49 one-time** Checkout Session Link (with Stripe Tax once registered, or Paddle as Merchant of Record), and set `VITE_STRIPE_CHECKOUT_URL`.
2. **Hosting:** Build a single `Dockerfile` bundling `engine/bloodscan` (Linux x86_64/arm64) + `web/dist` + lightweight Node HTTP server on Railway or Fly.io (`1 GB` RAM, `20s` clone timeout, rate-limited `/api/scan-github`).
3. **Privacy:** Zero-retention clones (`rmSync` in `finally`), no auth tokens stored, clear Privacy Policy & Terms link before going live.
