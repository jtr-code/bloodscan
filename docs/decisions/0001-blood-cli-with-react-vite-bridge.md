# ADR-0001: Blood CLI Engine with Vite Dev Middleware Bridge

## Status
Accepted

## Date
2026-12-27

## Context
We are building **BloodScan**, a local repository analyzer pairing a **Blood (`v0.0.23`)** backend engine with a **React 19 + Vite** frontend. Blood is currently pre-alpha; its CLI, filesystem (`std.sys.Fs`), path (`std.path`), and JSON (`std.json`) APIs are well suited for standalone binaries, whereas HTTP/TLS server APIs are early and unaudited. We need a low-friction, secure bridge between the React UI and the native Blood scanner.

## Decision
Build the Blood scanner as a standalone native CLI (`engine/bloodscan`) that accepts a target directory and emits JSON to `stdout`, and wire the React 19 frontend to it through a lightweight Vite dev-server middleware (`POST /api/scan`) using `child_process.execFile` (no shell) and strict `realpath` root containment.

## Alternatives Considered

### Standalone Blood HTTP Server
- Pros: Removes Node from the request path at runtime.
- Cons: Relies on pre-alpha networking APIs, requires running/managing two separate server processes, and requires CORS handling in dev.
- Rejected: Higher operational complexity and pre-alpha API surface risk for a local developer tool.

### Blood Compiled to WebAssembly in the Browser
- Pros: Zero backend process needed.
- Cons: Browser sandboxes cannot directly scan arbitrary local repo directories by path, and Blood Wasm-to-JS bindings add extra glue code.
- Rejected: Poor fit for local filesystem scanning.

### Separate Express / Fastify API Server
- Pros: Decoupled backend process for production hosting.
- Cons: Duplicates HTTP plumbing when Vite already runs a Node server in local development.
- Rejected: Violates minimal-code discipline (`ponytail`) for a single-user local workbench.

## Consequences
- `engine/` can be tested, benchmarked, and used directly from any terminal (`bloodscan <path> --json`) independent of the UI.
- `web/` needs only one dev command (`npm run dev`) to serve both the React 19 UI and `/api/scan`.
- Security validation (path canonicalization, allowlisted root enforcement, timeouts, buffer limits) lives in one audited TypeScript helper before `execFile` is called.
- If BloodScan is later packaged as a production hosted app, the middleware handler can be extracted into a standalone Node/Blood HTTP handler without changing the Blood CLI contract or React UI.
