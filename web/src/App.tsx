import { AlertCircle, Download, FolderSearch, Globe, Play, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ExportModal } from './components/ExportModal';
import { FindingsTable, type ActiveTab } from './components/FindingsTable';
import { TelemetryStrip } from './components/TelemetryStrip';
import type { ConfigPreset, ScanConfig, ScanReport } from './types';

const DEBT_KINDS = ['ALL', 'TODO', 'FIXME', 'HACK', 'XXX', 'shortcut'];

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

  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;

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
              <Download size={14} strokeWidth={1.85} />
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
          <div className="tablist" role="group" aria-label="Scan source">
            <button
              type="button"
              className={`tab-btn ${mode === 'local' ? 'mode-active' : ''}`}
              aria-pressed={mode === 'local'}
              onClick={() => setMode('local')}
            >
              <FolderSearch size={14} strokeWidth={1.85} />
              <span>Local Folder</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${mode === 'github' ? 'mode-active' : ''}`}
              aria-pressed={mode === 'github'}
              onClick={() => setMode('github')}
            >
              <Globe size={14} strokeWidth={1.85} />
              <span>Public GitHub URL</span>
            </button>
          </div>
        </div>

        <form className="scan-form" onSubmit={handleSubmit}>
          <label className="path-input-wrap">
            {mode === 'github' ? (
              <Globe size={17} strokeWidth={1.75} color="var(--ink-secondary)" />
            ) : (
              <FolderSearch size={17} strokeWidth={1.75} color="var(--ink-secondary)" />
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
            <Play size={14} strokeWidth={2.2} />
            <span>{loading ? 'Scanning…' : mode === 'github' ? 'Audit GitHub Repo' : 'Run Scan'}</span>
          </button>
        </form>

        {mode === 'local' && presets.length > 0 && (
          <div className="presets-row">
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
          </div>
        )}

        {mode === 'github' && (
          <p className="privacy-note">
            Zero-retention check: public repositories are shallow-cloned into an isolated temp folder
            and deleted immediately after the report is generated.
          </p>
        )}
      </section>

      {error && (
        <div role="alert" className="alert-banner">
          <div className="alert-left">
            <AlertCircle size={17} strokeWidth={2} />
            <span>{error}</span>
          </div>
          <button type="button" className="preset-pill" onClick={() => runCurrentScan()}>
            Retry
          </button>
        </div>
      )}

      <TelemetryStrip report={report} />

      <section className="panel" aria-label="Diagnostic results">
        <div className="panel-toolbar">
          <div role="tablist" aria-label="Report views" className="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'links'}
              className="tab-btn"
              onClick={() => setTab('links')}
            >
              <span>Broken Links</span>
              <span className={`tab-count ${brokenCount > 0 ? 'has-issues' : ''}`}>
                {brokenCount}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'debt'}
              className="tab-btn"
              onClick={() => setTab('debt')}
            >
              <span>Tech Debt</span>
              <span className="tab-count">{debtCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'files'}
              className="tab-btn"
              onClick={() => setTab('files')}
            >
              <span>Files</span>
              <span className="tab-count">{report?.total_files ?? 0}</span>
            </button>
          </div>

          <div className="filter-controls">
            {tab === 'debt' && (
              <div className="kind-pills" role="group" aria-label="Filter by marker kind">
                {DEBT_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className={`kind-pill ${debtKind === kind ? 'active' : ''}`}
                    onClick={() => setDebtKind(kind)}
                  >
                    {kind}
                  </button>
                ))}
              </div>
            )}
            <label className="search-wrap">
              <Search size={14} strokeWidth={1.75} color="var(--ink-secondary)" />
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

        <div role="tabpanel">
          {report ? (
            <FindingsTable tab={tab} report={report} query={query} debtKind={debtKind} />
          ) : (
            <div className="empty-state">
              <p className="empty-title">{loading ? 'Scanning repository…' : 'Ready to scan'}</p>
              <p>Select a target folder above to run a scan.</p>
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
  );
}
