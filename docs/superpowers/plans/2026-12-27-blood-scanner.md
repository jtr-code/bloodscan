# BloodScan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build BloodScan, a Codebase & Markdown Link / Debt Scanner with a native Blood `v0.0.23` CLI engine (`engine/`) and a React 19 + Vite workbench (`web/`).

**Architecture:** `engine/` walks a directory recursively using `std.sys.Fs` and `std.path`, detects broken relative Markdown links, collects tech-debt markers (`TODO`, `FIXME`, `HACK`, `XXX`, `shortcut:`), aggregates extension/file metrics, and emits `@derive(std.Json)` output. `web/` serves a React 19 SPA and adds a Vite middleware (`POST /api/scan`) that validates paths against an allowlisted root via `fs.realpathSync` and runs the compiled `bloodscan` binary via `execFile` without a shell.

**Tech Stack:** Blood `0.0.23`, Node `v25.6.0`, React 19, Vite, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-blood-scanner-design.md`

## Global Constraints
- Blood `v0.0.23` syntax (`pub`/`priv`, `.len()`, `needs { std.sys.Fs }`, `fails { ... }`, `provide { std.sys.Host }`, no `/* */`, no trailing `;`).
- `execFile` only (never `exec` or shell interpolation) with `15000` ms timeout and `5 * 1024 * 1024` byte maxBuffer.
- Path validation rejects empty paths, null bytes, non-directories, and resolved paths outside `BLOODSCAN_ALLOW_ROOT` (default: `$HOME/Desktop/codeSpace`).
- Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`) on API responses; generic client error messages without stack traces.
- Engine skips `.git`, `node_modules`, `target`, `dist`, `.blood`, `.superpowers`, `.next`, caps traversal depth at `32`, and skips files over `2 MiB` or invalid UTF-8.

## Review Focus
- Symlink or `..` traversal in `targetPath` attempting to read `/etc` or paths outside the allowlisted workspace root: pinned by boundary validation tests in `web/server/scanGuard.test.ts`.
- Markdown links inside fenced code blocks (```` ``` ````), inline backticks (`` `...` ``), external URLs (`https://`), or `#anchor`-only links producing false-positive broken links: pinned by `engine/src/markdown_tests.blood`.
- Markdown links with `#section` fragments or `?query` suffixes (`./guide.md#install`) failing `exists()` checks if fragments aren't stripped before filesystem lookup: pinned by `engine/src/markdown_tests.blood`.
- Binary files or huge generated files causing UTF-8 `Malformed` failures to abort the whole scan instead of skipping that file: pinned by `engine/src/scanner_tests.blood`.
- Rapid repeated Scan clicks or path edits causing stale out-of-order responses in the React UI: pinned by `AbortController` handling and UI state tests in `web/src/App.test.tsx`.

---

### Task 1: Scaffold Blood Package & Domain Types

**Files:**
- Create: `engine/package.blood`
- Create: `engine/src/types.blood`
- Test: `engine/src/types_tests.blood`

**Interfaces:**
- Produces: `types.BrokenLink`, `types.DebtItem`, `types.ExtStat`, `types.FileStat`, `types.ScanReport` (`@derive(std.Json, Show, Eq)` where appropriate), `types.is_ignored_dir(name: str) -> bool`.

- [ ] **Step 1: Write failing test in `engine/src/types_tests.blood`** asserting `types.is_ignored_dir(".git") == true`, `types.is_ignored_dir("node_modules") == true`, `types.is_ignored_dir("src") == false`, and `std.json.encode(report)` round-trip on an empty `ScanReport`.
- [ ] **Step 2: Run `blood test`** in `engine/` and confirm failure (missing definitions).
- [ ] **Step 3: Implement `engine/package.blood` and `engine/src/types.blood`**.
- [ ] **Step 4: Run `blood test`** and confirm PASS.
- [ ] **Step 5: Commit `engine/package.blood`, `engine/src/types.blood`, `engine/src/types_tests.blood`**.

### Task 2: Markdown Link Extractor & Resolver (TDD)

**Files:**
- Create: `engine/src/markdown.blood`
- Test: `engine/src/markdown_tests.blood`

**Interfaces:**
- Consumes: `types.BrokenLink`, `std.path`, `std.sys.Fs`
- Produces: `markdown.extract_links(content: str) -> Vec<markdown.ExtractedLink>`, `markdown.scan_markdown_file(repo_root: str, rel_file: str, content: str) -> Vec<types.BrokenLink> needs { std.sys.Fs }`.

- [ ] **Step 1: Write failing tests in `engine/src/markdown_tests.blood`** using `provide { std.sys.MemFs }` covering: valid relative link, broken relative link, link with `#anchor` fragment, external `https://` / `mailto:` / `#local` ignored, links inside fenced code blocks and inline code ignored, and image links `![alt](img.png)` checked or handled cleanly.
- [ ] **Step 2: Run `blood test` in `engine/`** and confirm FAIL.
- [ ] **Step 3: Implement `engine/src/markdown.blood`** with a clean line-by-line state machine (tracks ``` fence, strips inline backticks, parses `[...](target)`).
- [ ] **Step 4: Run `blood test`** and confirm PASS.
- [ ] **Step 5: Commit `engine/src/markdown.blood` and `engine/src/markdown_tests.blood`**.

### Task 3: Tech Debt Marker Scanner (TDD)

**Files:**
- Create: `engine/src/debt.blood`
- Test: `engine/src/debt_tests.blood`

**Interfaces:**
- Consumes: `types.DebtItem`
- Produces: `debt.scan_lines(rel_file: str, content: str) -> Vec<types.DebtItem>`.

- [ ] **Step 1: Write failing tests in `engine/src/debt_tests.blood`** covering `TODO`, `FIXME`, `HACK`, `XXX`, `shortcut:`, exact 1-based line numbers, trimmed snippet text, and ignoring normal prose words (`method` / `todo_count` false positives—require token boundary or `:` / whitespace after marker).
- [ ] **Step 2: Run `blood test` in `engine/`** and confirm FAIL.
- [ ] **Step 3: Implement `engine/src/debt.blood`**.
- [ ] **Step 4: Run `blood test`** and confirm PASS.
- [ ] **Step 5: Commit `engine/src/debt.blood` and `engine/src/debt_tests.blood`**.

### Task 4: Recursive Directory Scanner & CLI Entrypoint (TDD)

**Files:**
- Create: `engine/src/scanner.blood`
- Create: `engine/src/main.blood`
- Test: `engine/src/scanner_tests.blood`

**Interfaces:**
- Consumes: `types`, `markdown`, `debt`, `std.sys.Fs`, `std.path`, `std.json`, `std.perf`
- Produces: `scanner.scan_repo(root: str) -> types.ScanReport needs { std.sys.Fs } fails { std.sys.IoError }`, `main.main() -> u8`.

- [ ] **Step 1: Write failing tests in `engine/src/scanner_tests.blood`** using `provide { std.sys.MemFs }` (and/or `TempDir`) verifying: ignored dirs skipped, extension/line stats tallied, largest files sorted descending, invalid UTF-8 / binary files skipped without crashing, and non-existent root failing cleanly.
- [ ] **Step 2: Run `blood test` in `engine/`** and confirm FAIL.
- [ ] **Step 3: Implement `engine/src/scanner.blood` and `engine/src/main.blood`** (CLI accepts `<dir> [--json]`, prints JSON via `std.json.encode`, catches errors to stderr with exit code `1`).
- [ ] **Step 4: Run `blood test`, `blood check`, `blood lint`, and `blood build --release -o bloodscan`** in `engine/` and verify all pass + smoke-test `./bloodscan .. --json`.
- [ ] **Step 5: Commit `engine/src/scanner.blood`, `engine/src/main.blood`, `engine/src/scanner_tests.blood`**.

### Task 5: Vite API Middleware & Security Boundary Tests (TDD)

**Files:**
- Create: `web/package.json`
- Create: `web/tsconfig.json`
- Create: `web/vite.config.ts`
- Create: `web/server/scanGuard.ts`
- Create: `web/server/bloodPlugin.ts`
- Test: `web/server/scanGuard.test.ts`

**Interfaces:**
- Produces: `validateScanPath(rawPath: unknown, allowRoot: string) -> { ok: true, resolved: string } | { ok: false, status: number, error: string }`, Vite dev endpoints `GET /api/config` and `POST /api/scan`.

- [ ] **Step 1: Initialize `web/` dependencies (`react@^19`, `react-dom@^19`, `vite`, `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`, `typescript`, `lucide-react`)** with audit check.
- [ ] **Step 2: Write failing tests in `web/server/scanGuard.test.ts`** covering: missing/non-string path (`400`), null-byte path (`400`), path outside `allowRoot` / `..` traversal (`403`), non-existent path (`404`), file instead of directory (`400`), and valid directory inside `allowRoot` (`ok: true`).
- [ ] **Step 3: Run `npx vitest run server/scanGuard.test.ts`** and confirm FAIL.
- [ ] **Step 4: Implement `web/server/scanGuard.ts` and `web/server/bloodPlugin.ts`** (`execFile` with `15s` timeout, `5 MiB` buffer, security headers, generic error responses).
- [ ] **Step 5: Run `npx vitest run server/scanGuard.test.ts`** and confirm PASS, then commit.

### Task 6: React 19 Workbench UI & Frontend Tests (TDD)

**Files:**
- Create: `web/index.html`
- Create: `web/src/main.tsx`
- Create: `web/src/styles.css`
- Create: `web/src/types.ts`
- Create: `web/src/App.tsx`
- Create: `web/src/components/TelemetryStrip.tsx`
- Create: `web/src/components/FindingsTable.tsx`
- Test: `web/src/App.test.tsx`

**Interfaces:**
- Consumes: `POST /api/scan`, `GET /api/config`

- [ ] **Step 1: Self-host fonts (`Plus Jakarta Sans` + `JetBrains Mono`) via `impeccable font-fetch`** into `web/public/fonts/` (fallback gracefully if offline).
- [ ] **Step 2: Write failing tests in `web/src/App.test.tsx`** covering initial scan load, tab switching (`Broken Links`, `Tech Debt`, `Files`), search filtering, and error banner recovery on failed `/api/scan`.
- [ ] **Step 3: Run `npx vitest run src/App.test.tsx`** and confirm FAIL.
- [ ] **Step 4: Implement `web/index.html`, `web/src/styles.css`, `web/src/types.ts`, `web/src/components/*`, and `web/src/App.tsx`** adhering to `impeccable` craft floor (warm paper `#F7F5F0`, ink `#141413`, vermilion `#C82829` accent, tabular numerals, accessible keyboard focus & contrast).
- [ ] **Step 5: Run `npx vitest run` and `npm run build`** and confirm PASS, then commit.

### Task 7: Live Browser Verification, Security/Code/Prose Audits, Docs & Merge

**Files:**
- Create: `README.md`

- [ ] **Step 1: Write `README.md`** (covering setup, Blood CLI usage, React UI usage, security boundaries) and review all docs with `humanizer` principles.
- [ ] **Step 2: Start Vite dev server and verify live UI** via browser/DevTools (`browser-testing-with-devtools` + `impeccable` check): zero console/network errors, real scan of `blood-prototype`, interactive tabs/filters/path preset working.
- [ ] **Step 3: Run `npm audit`**, `blood check`, `blood lint`, `blood test`, `blood build --release`, `npx vitest run`, and `npm run build` (`verification-before-completion`).
- [ ] **Step 4: Run `security-and-hardening`, `ponytail-review`, and `ponytail-audit` checks** across the repo and fix any findings cleanly.
- [ ] **Step 5: Commit remaining docs/fixes with `caveman-commit` format, merge `feat/blood-scanner` cleanly into `main`, verify tests on `main`, and delete feature branch**.
