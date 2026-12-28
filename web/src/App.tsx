import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderSearch,
  Globe,
  Loader2,
  Play,
  Search,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ExportModal } from './components/ExportModal';
import {
  FindingsTable,
  filterBrokenLinks,
  filterDebtItems,
  type ActiveTab,
} from './components/FindingsTable';
import { TelemetryStrip } from './components/TelemetryStrip';
import { analyzeAudit, buildPrSummaryComment } from './lib/auditReport';
import { useSettleEffect, useSlidingIndicator } from './lib/motion';
import type { ConfigPreset, ScanConfig, ScanReport } from './types';

const DEBT_KINDS = ['ALL', 'SECRET', 'TODO', 'FIXME', 'HACK', 'XXX', 'shortcut'];
const TAB_ORDER: ActiveTab[] = ['links', 'debt', 'files', 'readiness'];
const LICENSE_STORAGE_KEY = 'bloodscan_agency_license';
const PUBLIC_DEMO_REPOS: ConfigPreset[] = [
  { label: 'jtr-code/bloodscan', path: 'https://github.com/jtr-code/bloodscan' },
  { label: 'expressjs/express', path: 'https://github.com/expressjs/express' },
  { label: 'vitejs/vite', path: 'https://github.com/vitejs/vite' },
];

function countFilteredMatches(
  report: ScanReport | null,
  tab: ActiveTab,
  query: string,
  debtKind: string,
): number {
  if (!report) return 0;
  const q = query.trim().toLowerCase();
  if (tab === 'links') return filterBrokenLinks(report.broken_links, q).length;
  if (tab === 'debt') return filterDebtItems(report.debt_items, q, debtKind).length;
  return q
    ? report.largest_files.filter((f) => f.path.toLowerCase().includes(q)).length
    : report.largest_files.length;
}

type ScanSourceMode = 'local' | 'github';

function DebtKindPills({
  debtKind,
  onSelect,
}: {
  debtKind: string;
  onSelect: (kind: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);

  useSlidingIndicator(containerRef, activeRef, pillRef, debtKind, {
    duration: 220,
    trackVertical: true,
  });

  return (
    <div ref={containerRef} className="kind-pills" role="group" aria-label="Filter by marker kind">
      <span ref={pillRef} className="kind-pill-bg" aria-hidden="true" />
      {DEBT_KINDS.map((kind) => (
        <button
          key={kind}
          ref={(el) => {
            if (debtKind === kind) activeRef.current = el;
          }}
          type="button"
          aria-pressed={debtKind === kind}
          className={`kind-pill ${debtKind === kind ? 'active' : ''}`}
          onClick={() => onSelect(kind)}
        >
          <span className="btn-layer">{kind}</span>
        </button>
      ))}
    </div>
  );
}

function PresetPills({
  presets,
  targetPath,
  onSelect,
}: {
  presets: ConfigPreset[];
  targetPath: string;
  onSelect: (path: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const activePath = presets.some((p) => p.path === targetPath) ? targetPath : '';

  if (!activePath) {
    activeRef.current = null;
  }

  useSlidingIndicator(containerRef, activeRef, pillRef, activePath, {
    duration: 220,
    trackVertical: true,
  });

  return (
    <div className="presets-row">
      <span className="presets-label">Quick targets:</span>
      <div ref={containerRef} className="preset-pills" role="group" aria-label="Quick targets">
        <span ref={pillRef} className="preset-pill-bg" aria-hidden="true" />
        {presets.map((preset) => {
          const isActive = targetPath === preset.path;
          return (
            <button
              key={preset.path}
              ref={(el) => {
                if (isActive) activeRef.current = el;
              }}
              type="button"
              aria-pressed={isActive}
              className={`preset-pill ${isActive ? 'active' : ''}`}
              onClick={() => onSelect(preset.path)}
            >
              <span className="btn-layer">{preset.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function App() {
  const [localScanEnabled, setLocalScanEnabled] = useState(true);
  const [mode, setMode] = useState<ScanSourceMode>('local');
  const [targetPath, setTargetPath] = useState('');
  const [githubUrl, setGithubUrl] = useState('https://github.com/jtr-code/bloodscan');
  const [presets, setPresets] = useState<ConfigPreset[]>([]);
  const [stripeCheckoutEnabled, setStripeCheckoutEnabled] = useState(false);
  const [agencyUnlocked, setAgencyUnlocked] = useState(false);
  const [unlockedBannerKey, setUnlockedBannerKey] = useState<string | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<ActiveTab>('links');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [debtKind, setDebtKind] = useState('ALL');
  const [exportOpen, setExportOpen] = useState(false);
  const [prCopied, setPrCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastNavKeyboardRef = useRef(false);
  const modeSwitchRef = useRef<HTMLDivElement | null>(null);
  const activeModeRef = useRef<HTMLButtonElement | null>(null);
  const modePillRef = useRef<HTMLSpanElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  const tabPillRef = useRef<HTMLSpanElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Record<ActiveTab, HTMLButtonElement | null>>({
    links: null,
    debt: null,
    files: null,
    readiness: null,
  });
  const baseId = useId();

  useSlidingIndicator(modeSwitchRef, activeModeRef, modePillRef, mode, { duration: 240 });
  useSlidingIndicator(tabListRef, activeTabRef, tabPillRef, tab, {
    instant: lastNavKeyboardRef.current,
    duration: 240,
  });
  const resultsKey = `${tab}:${deferredQuery}:${debtKind}:${report?.root ?? ''}:${report?.duration_ms ?? 0}`;
  const isFilterOnly = deferredQuery !== '' || debtKind !== 'ALL';
  const matchCount = useMemo(
    () => (query.trim() ? countFilteredMatches(report, tab, deferredQuery, debtKind) : null),
    [report, tab, query, deferredQuery, debtKind],
  );
  const tabPanelRef = useSettleEffect(resultsKey, {
    y: isFilterOnly ? 3 : 5,
    duration: isFilterOnly ? 180 : 200,
    startOpacity: isFilterOnly ? 0.35 : 0.2,
    skip: lastNavKeyboardRef.current,
  });

  function saveUnlockedLicense(key: string) {
    setAgencyUnlocked(true);
    try {
      window.localStorage?.setItem(LICENSE_STORAGE_KEY, key);
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
  }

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
    if (mode === 'github' || !localScanEnabled) {
      const trimmed = (overridePath ?? githubUrl).trim();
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
        const searchParams = new URLSearchParams(window.location.search);
        const checkoutStatus = searchParams.get('checkout');
        const sessionId = searchParams.get('session_id');

        const authPromise = (async () => {
          if (checkoutStatus === 'success' && sessionId) {
            try {
              const verifyRes = await fetch(
                `/api/checkout/session?session_id=${encodeURIComponent(sessionId)}`,
              );
              if (!active) return;
              if (verifyRes.ok) {
                const payload = (await verifyRes.json()) as { unlocked?: boolean; license?: string };
                if (payload.unlocked && payload.license) {
                  saveUnlockedLicense(payload.license);
                  setUnlockedBannerKey(payload.license);
                  setPaymentNotice(null);
                  window.history.replaceState({}, '', window.location.pathname);
                } else if (verifyRes.status === 202) {
                  setPaymentNotice(
                    'Payment is still confirming with Stripe. Reload in a few seconds to claim your Agency Pass license key.',
                  );
                }
              } else {
                setPaymentNotice(
                  'Payment confirmation could not be verified yet. Refresh to retry while keeping your session ID.',
                );
              }
            } catch {
              if (active) {
                setPaymentNotice('Could not reach Stripe verification. Refresh to retry.');
              }
            }
          } else {
            let storedKey = '';
            try {
              storedKey = window.localStorage?.getItem(LICENSE_STORAGE_KEY) ?? '';
            } catch {
              storedKey = '';
            }
            if (storedKey) {
              try {
                const r = await fetch('/api/license/verify', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ license: storedKey }),
                });
                const data = r.ok ? ((await r.json()) as { valid?: boolean }) : null;
                if (active && data?.valid) setAgencyUnlocked(true);
              } catch {
                // Ignore background check failures cleanly.
              }
            }
          }
        })();

        const configPromise = fetch('/api/config');
        const [res] = await Promise.all([configPromise, authPromise]);
        if (!res.ok) throw new Error('Config unavailable');
        const cfg = (await res.json()) as ScanConfig;
        if (!active) return;

        const isLocalAllowed = cfg.localScanEnabled !== false;
        const nextMode: ScanSourceMode =
          cfg.defaultMode ?? (isLocalAllowed ? 'local' : 'github');

        setLocalScanEnabled(isLocalAllowed);
        setMode(nextMode);
        setPresets(cfg.presets ?? []);
        setStripeCheckoutEnabled(Boolean(cfg.stripeCheckoutEnabled));
        setTargetPath(cfg.defaultRoot);

        if (nextMode === 'github' || !isLocalAllowed) {
          await executeScan('/api/scan-github', {
            repoUrl: 'https://github.com/jtr-code/bloodscan',
          });
        } else {
          await executeScan('/api/scan', { targetPath: cfg.defaultRoot });
        }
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

  async function handleCopyPrSummary() {
    if (!report) return;
    try {
      await navigator.clipboard?.writeText(buildPrSummaryComment(report));
      setPrCopied(true);
      setTimeout(() => setPrCopied(false), 1600);
    } catch {
      // Clipboard unavailable; ignore cleanly.
    }
  }

  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;
  const readinessAudit = useMemo(() => (report ? analyzeAudit(report) : null), [report]);
  const readinessPassed = readinessAudit
    ? readinessAudit.checklist.filter((c) => c.status === 'pass').length
    : 0;
  const readinessTotal = readinessAudit?.checklist.length ?? 0;

  return (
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
              Pre-handover repository audit for broken docs links, exposed keys, debt, and launch hygiene
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          {report && (
            <>
              <button
                type="button"
                className="preset-pill export-trigger"
                onClick={() => void handleCopyPrSummary()}
              >
                {prCopied ? (
                  <Check size={14} strokeWidth={2} color="var(--ok)" aria-hidden="true" />
                ) : (
                  <Copy size={14} strokeWidth={1.85} aria-hidden="true" />
                )}
                <span>{prCopied ? 'Copied PR Summary' : 'Copy PR Summary'}</span>
              </button>
              <button
                type="button"
                className="preset-pill export-trigger"
                onClick={() => setExportOpen(true)}
              >
                <Download size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>Export Audit Report</span>
              </button>
            </>
          )}
          <div className="engine-badge" aria-live="polite">
            <span className={`engine-dot ${loading ? 'scanning' : ''}`} />
            <span>{loading ? 'Scanning…' : report ? 'Ready' : 'Idle'}</span>
          </div>
        </div>
      </header>

      <section className="scan-bar" aria-label="Target repository">
        {localScanEnabled && (
          <div className="mode-row">
            <div ref={modeSwitchRef} className="mode-switch" role="group" aria-label="Scan source">
              <span ref={modePillRef} className="mode-pill-bg" aria-hidden="true" />
              <button
                ref={(el) => {
                  if (mode === 'local') activeModeRef.current = el;
                }}
                type="button"
                className={`mode-btn ${mode === 'local' ? 'mode-active' : ''}`}
                aria-pressed={mode === 'local'}
                onClick={() => setMode('local')}
              >
                <FolderSearch size={14} strokeWidth={1.85} aria-hidden="true" className="btn-layer" />
                <span className="btn-layer">Local Folder</span>
              </button>
              <button
                ref={(el) => {
                  if (mode === 'github') activeModeRef.current = el;
                }}
                type="button"
                className={`mode-btn ${mode === 'github' ? 'mode-active' : ''}`}
                aria-pressed={mode === 'github'}
                onClick={() => setMode('github')}
              >
                <Globe size={14} strokeWidth={1.85} aria-hidden="true" className="btn-layer" />
                <span className="btn-layer">Public GitHub URL</span>
              </button>
            </div>
          </div>
        )}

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

        {mode === 'local' && localScanEnabled && presets.length > 0 && (
          <PresetPills
            presets={presets}
            targetPath={targetPath}
            onSelect={(path) => {
              setTargetPath(path);
              runCurrentScan(path);
            }}
          />
        )}

        {(mode === 'github' || !localScanEnabled) && (
          <>
            <PresetPills
              presets={PUBLIC_DEMO_REPOS}
              targetPath={githubUrl.replace(/\.git$/i, '').replace(/\/+$/, '')}
              onSelect={(url) => {
                setGithubUrl(url);
                runCurrentScan(url);
              }}
            />
            <p className="privacy-note">
              Zero-retention check: public repositories are shallow-cloned into an isolated temp
              folder and deleted immediately after the report is generated.
            </p>
          </>
        )}
      </section>

      {unlockedBannerKey && (
        <div role="status" className="success-banner">
          <div className="alert-left">
            <CheckCircle2 size={17} strokeWidth={2} aria-hidden="true" />
            <span>
              Agency Audit Pass unlocked! Save your license key:{' '}
              <code className="mono">{unlockedBannerKey}</code>
            </span>
          </div>
          <button
            type="button"
            className="preset-pill"
            onClick={() => setUnlockedBannerKey(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {paymentNotice && (
        <div role="alert" className="alert-banner">
          <div className="alert-left">
            <AlertCircle size={17} strokeWidth={2} aria-hidden="true" />
            <span>{paymentNotice}</span>
          </div>
          <button type="button" className="preset-pill" onClick={() => window.location.reload()}>
            Check again
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="alert-banner">
          <div className="alert-left">
            <AlertCircle size={17} strokeWidth={2} aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button type="button" className="preset-pill" onClick={() => runCurrentScan()}>
            Retry
          </button>
        </div>
      )}

      <TelemetryStrip report={report} />

      <section className="panel" aria-label="Diagnostic results" aria-busy={loading}>
        {loading && <div className="panel-progress" aria-hidden="true" />}
        <div className="panel-toolbar">
          <div ref={tabListRef} role="tablist" aria-label="Report views" className="tablist">
            <span ref={tabPillRef} className="tab-pill-bg" aria-hidden="true" />
            <button
              ref={(el) => {
                tabRefs.current.links = el;
                if (tab === 'links') activeTabRef.current = el;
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
              <span className="btn-layer">Broken Links</span>
              <span className={`tab-count btn-layer ${brokenCount > 0 ? 'has-issues' : ''}`}>
                {brokenCount.toLocaleString()}
              </span>
            </button>
            <button
              ref={(el) => {
                tabRefs.current.debt = el;
                if (tab === 'debt') activeTabRef.current = el;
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
              <span className="btn-layer">Tech Debt</span>
              <span className="tab-count btn-layer">{debtCount.toLocaleString()}</span>
            </button>
            <button
              ref={(el) => {
                tabRefs.current.files = el;
                if (tab === 'files') activeTabRef.current = el;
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
              <span className="btn-layer">Files</span>
              <span className="tab-count btn-layer">{(report?.total_files ?? 0).toLocaleString()}</span>
            </button>
            <button
              ref={(el) => {
                tabRefs.current.readiness = el;
                if (tab === 'readiness') activeTabRef.current = el;
              }}
              id={`${baseId}-tab-readiness`}
              type="button"
              role="tab"
              aria-selected={tab === 'readiness'}
              tabIndex={tab === 'readiness' ? 0 : -1}
              className="tab-btn"
              onClick={() => selectTabByPointer('readiness')}
              onKeyDown={(e) => handleTabKeyDown(e, 'readiness')}
            >
              <span className="btn-layer">Readiness</span>
              <span className="tab-count btn-layer">
                {report ? `${readinessPassed}/${readinessTotal}` : '—'}
              </span>
            </button>
          </div>

          <div className="filter-controls">
            {tab === 'debt' && <DebtKindPills debtKind={debtKind} onSelect={setDebtKind} />}
            {tab !== 'readiness' && (
              <div className="search-wrap">
                <Search size={14} strokeWidth={1.75} color="var(--ink-secondary)" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter findings…"
                  aria-label="Filter findings"
                />
                {matchCount !== null && (
                  <span className="search-count nums" aria-live="polite">
                    {matchCount.toLocaleString()}
                  </span>
                )}
                {query && (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="Clear filter"
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X size={12} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
          {report?.truncated && (
            <div className="scan-live-banner" role="status">
              <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />
              <span>
                Partial results: scan limit reached ({(report.broken_total ?? report.broken_links.length).toLocaleString()} broken links,{' '}
                {(report.debt_total ?? report.debt_items.length).toLocaleString()} debt markers detected).
              </span>
            </div>
          )}
          {loading && report && (
            <div className="scan-live-banner" role="status" aria-live="polite">
              <Loader2 size={14} strokeWidth={2.2} className="spin-icon" aria-hidden="true" />
              <span>
                {mode === 'github'
                  ? 'Cloning and analyzing public GitHub repository…'
                  : 'Scanning repository files…'}
              </span>
            </div>
          )}
          {loading && !report ? (
            <div className="skeleton-list" aria-label="Loading scan results">
              <div className="skeleton-row" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </div>
          ) : report ? (
            <div ref={tabPanelRef} className={`panel-results ${loading ? 'is-scanning' : ''}`}>
              <FindingsTable tab={tab} report={report} query={deferredQuery} debtKind={debtKind} />
            </div>
          ) : (
            <div className="empty-state">
              <p className="empty-title">Ready to scan</p>
              <p>Select a target folder or enter a public GitHub URL above.</p>
            </div>
          )}
        </div>
      </section>

      <footer className="site-footer">
        <p className="footer-copy">
          Stateless Blood engine checks in milliseconds. Public GitHub scans delete temp clones immediately.
        </p>
        <button
          type="button"
          className="link-btn"
          aria-expanded={privacyOpen}
          onClick={() => setPrivacyOpen((prev) => !prev)}
        >
          {privacyOpen ? 'Hide Privacy & Terms' : 'Privacy Policy & Terms'}
        </button>
      </footer>

      {privacyOpen && (
        <section className="privacy-panel" aria-label="Privacy policy and terms of use">
          <h3>Zero-Retention Privacy Policy &amp; Terms</h3>
          <p>
            <strong>Repository data:</strong> Public GitHub repositories submitted via URL are
            shallow-cloned (<code>--depth=1</code>) with symlinks disabled into an isolated temporary
            directory and deleted immediately in a <code>finally</code> block when scanning finishes
            (or times out). Recent public repo summaries may be cached briefly in memory (up to 10
            minutes) solely to prevent duplicate cloning load.
          </p>
          <p>
            <strong>Payments, licensing &amp; refunds:</strong> Agency Audit Pass purchases ($49
            one-time) are processed directly by Stripe Checkout; BloodScan never receives or stores
            card details. Activated license keys are stored locally in your browser. For refund or
            support requests within 14 days of purchase, contact the repository operator listed in
            the deployed host footer or Stripe receipt.
          </p>
        </section>
      )}

      {exportOpen && report && (
        <ExportModal
          report={report}
          stripeCheckoutEnabled={stripeCheckoutEnabled}
          agencyUnlocked={agencyUnlocked}
          onLicenseUnlocked={(key) => {
            saveUnlockedLicense(key);
            setUnlockedBannerKey(key);
          }}
          onClose={() => setExportOpen(false)}
        />
      )}
    </main>
  );
}
