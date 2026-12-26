# BloodScan Design Spec

## Intent and Why
Build a local **Codebase & Markdown Link / Debt Scanner** in `blood-prototype` that pairs a **Blood (`v0.0.23`)** native engine with a **React 19 + Vite** web workbench. The user wants a real working prototype built scratch-to-end that proves Blood can power fast local tooling behind a modern web UI.

## Goals
- Scan any local directory under the allowed workspace root and report:
  1. **Broken Markdown links:** relative `[label](target)` links whose resolved path does not exist on disk.
  2. **Tech debt markers:** `TODO`, `FIXME`, `HACK`, `XXX`, and `shortcut:` lines across text/source files.
  3. **Repo breakdown:** file count, total lines, byte size, per-extension counts/lines, top largest files, and Blood engine scan duration (`ms`).
- Expose a clean JSON CLI contract (`bloodscan <dir> [--json]`) with `std.sys.MemFs`-backed unit tests, `blood check`, `blood lint`, and a release native binary.
- Serve a React 19 + Vite dashboard via a Vite dev middleware endpoint (`POST /api/scan`) that executes the compiled binary safely without a shell.

## Non-Goals and Anti-Goals
- **Non-goals:** Remote git cloning, external HTTP link checking (`https://...`), user accounts, database persistence, or deploying to a public multi-tenant server.
- **Anti-goals:** Building a separate Express/FastAPI server when Vite middleware already bridges React to the Blood binary; reimplementing features Blood's `std` already provides; leaking host filesystem paths outside the allowed root or passing unsanitized strings through a shell.

## Constraints
- **Toolchain:** Blood `0.0.23` (`macos-arm64`), Node `v25.6.0`, React 19, Vite, TypeScript.
- **Security:** `execFile` with fixed argument array (no `sh -c`), canonicalized `realpath` root containment check under `$HOME/Desktop/codeSpace` (or `BLOODSCAN_ALLOW_ROOT` override), `5 MiB` stdout cap, `15s` execution timeout, per-file read size cap (`2 MiB`) and max depth (`32`) inside Blood to prevent symlink/huge-file stalls.
- **Visual Direction:** Daylight diagnostic instrument palette (warm alabaster paper `#F7F5F0`, ink `#141413`, vermilion `#C82829` reserved for broken links/critical debt/scan trigger), self-hosted fonts, tabular numerals, zero generic hero-metric card grids.

## Approaches Considered
1. **Blood CLI returning JSON + Vite Dev Middleware + React 19 SPA (Chosen):** Blood focuses on what `v0.0.23` excels at—fast filesystem traversal, text scanning, and `@derive(std.Json)` serialization—while Vite serves React 19 and bridges `/api/scan` via `execFile`. Easy to test independently via CLI and browser.
2. **Blood native HTTP server + React SPA:** Couples the prototype to pre-alpha socket/HTTP stdlib behavior and adds CORS/port management overhead. Rejected for unnecessary moving parts.
3. **Blood compiled to WebAssembly inside React:** Cannot directly walk arbitrary local directories on disk without File System Access API shims and early Wasm JS-interop friction. Rejected because local repo scanning needs real filesystem speed.

## Builder Scope
- `engine/`: Blood package (`bloodscan`) with scanner library modules (`types`, `markdown`, `debt`, `scanner`), unit tests (`*_tests.blood`), and CLI entrypoint (`main`).
- `web/`: React 19 + Vite + TypeScript app, Vite API middleware plugin with path validation tests, UI components, and unit tests.
- `docs/`: This spec, ADR-0001, implementation plan, and root `README.md`.
