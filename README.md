# BloodScan

A local codebase, Markdown link, and tech-debt scanner pairing a **Blood (`v0.0.23`)** native engine with a **React 19 + Vite** workbench.

## Structure

- `engine/` — Blood `0.0.23` CLI (`bloodscan`) that walks directories, checks relative Markdown links, collects `TODO`/`FIXME`/`HACK`/`XXX`/`shortcut:` markers, and summarizes file/extension stats as JSON.
- `web/` — React 19 + Vite TypeScript UI with a dev middleware (`POST /api/scan`) that validates target paths and runs `engine/bloodscan` via `execFile`.
- `docs/` — Design spec, [ADR-0001](docs/decisions/0001-blood-cli-with-react-vite-bridge.md), and implementation plan.

## Prerequisites

- **Blood `0.0.23`** on `PATH` (`~/.blood/bin`)
- **Node.js 22+** (`npm`)

## Quick Start

1. Build and test the Blood scanner binary:

```sh
cd engine
blood test
blood check && blood lint
blood build --release -o bloodscan
```

2. Run the React 19 + Vite workbench:

```sh
cd web
npm install
npm test
npm run dev
```

Open the local Vite URL (`http://127.0.0.1:5173`) to scan local directories or public `https://github.com/<owner>/<repo>` URLs and export Markdown or client-ready HTML/PDF handover audit reports.

Set `BLOODSCAN_CHECKOUT_URL` to link your Stripe Checkout Session for the Agency Audit Pass.

## CLI Usage

```sh
./engine/bloodscan .
./engine/bloodscan . --json
```

## Security Notes

- The Vite `/api/scan` middleware canonicalizes paths with `fs.realpathSync` and rejects symlinks or `..` traversals outside `BLOODSCAN_ALLOW_ROOT` (defaulting to `$HOME/Desktop/codeSpace`, or the repo root).
- `engine/bloodscan` is invoked with `execFile` using a fixed argument array (no shell), a 15-second timeout, and a 5 MiB output cap.
- The Blood engine skips symlinks, caps recursion at depth 32, and skips binary or >2 MiB files.
