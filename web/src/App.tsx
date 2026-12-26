import { AlertCircle, Download, FolderSearch, Globe, Loader2, Play, Search } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { ExportModal } from './components/ExportModal';
import { FindingsTable, type ActiveTab } from './components/FindingsTable';
import { TelemetryStrip } from './components/TelemetryStrip';
import type { ConfigPreset, ScanConfig, ScanReport } from './types';

const DEBT_KINDS = ['ALL', 'TODO', 'FIXME', 'HACK', 'XXX', 'shortcut'];
const TAB_ORDER: ActiveTab[] = ['links', 'debt', 'files'];
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

type ScanSourceMode = 'local' | 'github';

export default function App() {
  const [mode, setMode] = useState<ScanSourceMode>('local');
  const [targetPath, setTargetPath] = useState('');
  const [githubUrl, setGithubUrl] = useState('https://github.com/jtr-code/bloodscan');
  const [presets, setPresets] = useState<ConfigPreset[]>([]);
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [report, setReport] = useState<ScanReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ActiveTab>('links');
  const [query, setQuery] = useState('');
  const [debtKind, setDebtKind] = useState('ALL');
  const [exportOpen, setExportOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastNavKeyboardRef = useRef(false);
  const tabRefs = useRef<Record<ActiveTab, HTMLButtonElement | null>>({
    links: null,
    debt: null,
    files: null,
  });
  const baseId = useId();

  async function executeScan(endpoint: '/api/scan' | '/api/scan-github', payload: Record<string, string>) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const msg =
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: unknown }).error)
            : 'Scan request failed.';
        setError(msg);
        return;
      }
      setReport(data as ScanReport);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setError('Could not reach the local scan service.');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }

  function runCurrentScan(overridePath?: string) {
    if (mode === 'github' && !overridePath) {
      const trimmed = githubUrl.trim();
      if (!trimmed) {
        setError('Enter a public GitHub repository URL to scan.');
        return;
      }
      void executeScan('/api/scan-github', { repoUrl: trimmed });
      return;
    }

    const pathValue = (overridePath ?? targetPath).trim();
    if (!pathValue) {
      setError('Enter a directory path inside your workspace to scan.');
      return;
    }
    void executeScan('/api/scan', { targetPath: pathValue });
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/config');
        if (!res.ok) throw new Error('Config unavailable');
        const cfg = (await res.json()) as ScanConfig;
        if (!active) return;
        setPresets(cfg.presets ?? []);
        setCheckoutUrl(cfg.checkoutUrl ?? '');
        setTargetPath(cfg.defaultRoot);
        await executeScan('/api/scan', { targetPath: cfg.defaultRoot });
      } catch {
        if (!active) return;
        setError('Unable to load initial workspace configuration.');
      }
    })();

    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    runCurrentScan();
  }

  function handleTabKeyDown(e: React.KeyboardEvent, current: ActiveTab) {
    const idx = TAB_ORDER.indexOf(current);
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1;

    if (nextIdx === null) return;
    e.preventDefault();
    lastNavKeyboardRef.current = true;
    const nextTab = TAB_ORDER[nextIdx];
    setTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function selectTabByPointer(nextTab: ActiveTab) {
    lastNavKeyboardRef.current = false;
    setTab(nextTab);
  }

  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;

  return (
    <MotionConfig reducedMotion="user">
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <svg className="brand-mark" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <rect width="36" height="36" rx="9" fill="#141413" />
            <path
              d="M18 7C18 7 10.5 16.2 10.5 21.5C10.5 25.6421 13.8579 29 18 29C22.1421 29 25.5 25.6421 25.5 21.5C25.5 16.2 18 7 18 7Z"
              fill="#B91C1C"
            />
            <circle cx="18" cy="22" r="3" fill="#F7F5F0" />
          </svg>
          <div>
            <h1 className="brand-title">BloodScan</h1>
            <p className="brand-sub">
              Audit any repository for broken Markdown links, tech debt, and oversized files before handover
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          {report && (
            <button
              type="button"
              className="preset-pill export-trigger"
              onClick={() => setExportOpen(true)}
            >
              <Download size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Export Audit Report</span>
            </button>
          )}
          <div className="engine-badge" aria-live="polite">
            <span className={`engine-dot ${loading ? 'scanning' : ''}`} />
            <span>{loading ? 'Scanning…' : report ? 'Ready' : 'Idle'}</span>
          </div>
        </div>
      </header>

      <section className="scan-bar" aria-label="Target repository">
        <div className="mode-row">
          <div className="mode-switch" role="group" aria-label="Scan source">
            <button
              type="button"
              className={`mode-btn ${mode === 'local' ? 'mode-active' : ''}`}
              aria-pressed={mode === 'local'}
              onClick={() => setMode('local')}
            >
              {mode === 'local' && (
                <motion.span
                  layoutId="scan-mode-pill"
                  className="mode-pill-bg"
                  transition={{ type: 'spring', bounce: 0.14, duration: 0.34 }}
                  aria-hidden="true"
                />
              )}
              <FolderSearch size={14} strokeWidth={1.85} aria-hidden="true" className="btn-layer" />
              <span className="btn-layer">Local Folder</span>
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'github' ? 'mode-active' : ''}`}
              aria-pressed={mode === 'github'}
              onClick={() => setMode('github')}
            >
              {mode === 'github' && (
                <motion.span
                  layoutId="scan-mode-pill"
                  className="mode-pill-bg"
                  transition={{ type: 'spring', bounce: 0.14, duration: 0.34 }}
                  aria-hidden="true"
                />
              )}
              <Globe size={14} strokeWidth={1.85} aria-hidden="true" className="btn-layer" />
              <span className="btn-layer">Public GitHub URL</span>
            </button>
          </div>
        </div>

        <form className="scan-form" onSubmit={handleSubmit}>
          <label className="path-input-wrap">
            {mode === 'github' ? (
              <Globe size={17} strokeWidth={1.75} color="var(--ink-secondary)" aria-hidden="true" />
            ) : (
              <FolderSearch size={17} strokeWidth={1.75} color="var(--ink-secondary)" aria-hidden="true" />
            )}
            <input
              type="text"
              className="path-input"
              value={mode === 'github' ? githubUrl : targetPath}
              onChange={(e) =>
                mode === 'github' ? setGithubUrl(e.target.value) : setTargetPath(e.target.value)
              }
              placeholder={
                mode === 'github' ? 'https://github.com/owner/repo' : '/path/to/repository'
              }
              aria-label={
                mode === 'github' ? 'Public GitHub repository URL' : 'Repository directory path'
              }
            />
          </label>
          <button type="submit" className="scan-btn" disabled={loading}>
            {loading ? (
              <Loader2 size={14} strokeWidth={2.2} className="spin-icon" aria-hidden="true" />
            ) : (
              <Play size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            <span>{loading ? 'Scanning…' : mode === 'github' ? 'Audit GitHub Repo' : 'Run Scan'}</span>
          </button>
        </form>

        <AnimatePresence mode="wait" initial={false}>
          {mode === 'local' && presets.length > 0 && (
            <motion.div
              key="presets-local"
              className="presets-row"
              initial={{ opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 3 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
            >
              <span className="presets-label">Quick targets:</span>
              {presets.map((preset) => (
                <button
                  key={preset.path}
                  type="button"
                  className={`preset-pill ${targetPath === preset.path ? 'active' : ''}`}
                  onClick={() => {
                    setTargetPath(preset.path);
                    runCurrentScan(preset.path);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </motion.div>
          )}

          {mode === 'github' && (
            <motion.p
              key="privacy-github"
              className="privacy-note"
              initial={{ opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 3 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
            >
              Zero-retention check: public repositories are shallow-cloned into an isolated temp folder
              and deleted immediately after the report is generated.
            </motion.p>
          )}
        </AnimatePresence>
      </section>

      <AnimatePresence initial={false}>
        {error && (
          <motion.div
            key={error}
            role="alert"
            className="alert-banner"
            initial={{ opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
          >
            <div className="alert-left">
              <AlertCircle size={17} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button type="button" className="preset-pill" onClick={() => runCurrentScan()}>
              Retry
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <TelemetryStrip report={report} />

      <section className="panel" aria-label="Diagnostic results" aria-busy={loading}>
        <AnimatePresence>
          {loading && (
            <motion.div
              className="panel-progress"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              aria-hidden="true"
            />
          )}
        </AnimatePresence>
        <div className="panel-toolbar">
          <div role="tablist" aria-label="Report views" className="tablist">
            <button
              ref={(el) => {
                tabRefs.current.links = el;
              }}
              id={`${baseId}-tab-links`}
              type="button"
              role="tab"
              aria-selected={tab === 'links'}
              tabIndex={tab === 'links' ? 0 : -1}
              className="tab-btn"
              onClick={() => selectTabByPointer('links')}
              onKeyDown={(e) => handleTabKeyDown(e, 'links')}
            >
              {tab === 'links' && (
                <>
                  <motion.span
                    layoutId="report-tab-bg"
                    className="tab-pill-bg"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                  <motion.span
                    layoutId="report-tab-indicator"
                    className="tab-indicator"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                </>
              )}
              <span className="btn-layer">Broken Links</span>
              <span className={`tab-count btn-layer ${brokenCount > 0 ? 'has-issues' : ''}`}>
                {brokenCount.toLocaleString()}
              </span>
            </button>
            <button
              ref={(el) => {
                tabRefs.current.debt = el;
              }}
              id={`${baseId}-tab-debt`}
              type="button"
              role="tab"
              aria-selected={tab === 'debt'}
              tabIndex={tab === 'debt' ? 0 : -1}
              className="tab-btn"
              onClick={() => selectTabByPointer('debt')}
              onKeyDown={(e) => handleTabKeyDown(e, 'debt')}
            >
              {tab === 'debt' && (
                <>
                  <motion.span
                    layoutId="report-tab-bg"
                    className="tab-pill-bg"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                  <motion.span
                    layoutId="report-tab-indicator"
                    className="tab-indicator"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                </>
              )}
              <span className="btn-layer">Tech Debt</span>
              <span className="tab-count btn-layer">{debtCount.toLocaleString()}</span>
            </button>
            <button
              ref={(el) => {
                tabRefs.current.files = el;
              }}
              id={`${baseId}-tab-files`}
              type="button"
              role="tab"
              aria-selected={tab === 'files'}
              tabIndex={tab === 'files' ? 0 : -1}
              className="tab-btn"
              onClick={() => selectTabByPointer('files')}
              onKeyDown={(e) => handleTabKeyDown(e, 'files')}
            >
              {tab === 'files' && (
                <>
                  <motion.span
                    layoutId="report-tab-bg"
                    className="tab-pill-bg"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                  <motion.span
                    layoutId="report-tab-indicator"
                    className="tab-indicator"
                    transition={
                      lastNavKeyboardRef.current
                        ? { duration: 0 }
                        : { type: 'spring', bounce: 0, duration: 0.28 }
                    }
                    aria-hidden="true"
                  />
                </>
              )}
              <span className="btn-layer">Files</span>
              <span className="tab-count btn-layer">{(report?.total_files ?? 0).toLocaleString()}</span>
            </button>
          </div>

          <div className="filter-controls">
            <AnimatePresence initial={false}>
              {tab === 'debt' && (
                <motion.div
                  className="kind-pills"
                  role="group"
                  aria-label="Filter by marker kind"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: EASE_OUT }}
                >
                  {DEBT_KINDS.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={debtKind === kind}
                      className={`kind-pill ${debtKind === kind ? 'active' : ''}`}
                      onClick={() => setDebtKind(kind)}
                    >
                      {debtKind === kind && (
                        <motion.span
                          layoutId="debt-kind-bg"
                          className="kind-pill-bg"
                          transition={{ type: 'spring', bounce: 0.14, duration: 0.26 }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="btn-layer">{kind}</span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
            <label className="search-wrap">
              <Search size={14} strokeWidth={1.75} color="var(--ink-secondary)" aria-hidden="true" />
              <input
                type="search"
                className="search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter findings…"
                aria-label="Filter findings"
              />
            </label>
          </div>
        </div>

        <div role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
          {loading && !report ? (
            <div className="skeleton-list" aria-label="Loading scan results">
              <div className="skeleton-row" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </div>
          ) : report ? (
            <motion.div
              key={tab}
              initial={lastNavKeyboardRef.current ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                lastNavKeyboardRef.current
                  ? { duration: 0 }
                  : { duration: 0.2, ease: EASE_OUT }
              }
            >
              <FindingsTable tab={tab} report={report} query={query} debtKind={debtKind} />
            </motion.div>
          ) : (
            <div className="empty-state">
              <p className="empty-title">Ready to scan</p>
              <p>Select a target folder or enter a public GitHub URL above.</p>
            </div>
          )}
        </div>
      </section>

      {exportOpen && report && (
        <ExportModal
          report={report}
          checkoutUrl={checkoutUrl}
          onClose={() => setExportOpen(false)}
        />
      )}
    </main>
    </MotionConfig>
  );
}
