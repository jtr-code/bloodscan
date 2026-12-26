# Product Marketing Context — BloodScan

## Product
- **Name:** BloodScan
- **One-liner:** Instant codebase handover & pre-release audit tool that catches broken Markdown links, tech-debt markers (`TODO`, `FIXME`, `HACK`, `XXX`, `shortcut:`), and bloated files in milliseconds.
- **Form:** Local CLI + Web Workbench (`engine/` in Blood `v0.0.23`, `web/` in React 19 + Vite).
- **Verified proof points:**
  - Scanned 36 files (6,111 lines) in 3 ms locally.
  - Zero-retention public GitHub URL scan (`git clone --depth=1` with `core.symlinks=false`, deleted immediately after scan).
  - Self-contained web bundle (`73.4 KB` gzipped JS).

## Target Customers (ICP)
1. **Freelance developers & boutique agencies** handing over codebases or auditing client repos before taking on retainers.
2. **Startup tech leads & open-source maintainers** checking documentation links and buried `FIXME`/`TODO` debt before a release.

## Positioning & Differentiation
- **Not a heavy CI suite:** Unlike SonarCloud or CodeScene, BloodScan requires zero repo OAuth, zero config files, and no per-seat enterprise onboarding.
- **Built for deliverables:** Combines dead doc links + tech-debt inventory + file weight into one shareable client audit report.

## Pricing & Offer (Plan A)
- **Free:** Unlimited local CLI scans + instant public GitHub repo scans + Markdown summary export.
- **Agency Audit Pass ($49 one-time or $29/mo):** Client-ready HTML/PDF Executive Audit Report with Health Score breakdown, unbranded white-label header, and priority email support.

## Constraints
- Never invent customer counts, testimonials, or unmeasured performance claims.
- Keep copy plain, specific, and free of AI clichés.
