import { AlertCircle, FolderSearch, Play, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FindingsTable, type ActiveTab } from './components/FindingsTable';
import { TelemetryStrip } from './components/TelemetryStrip';
import type { ConfigPreset, ScanConfig, ScanReport } from './types';

const DEBT_KINDS = ['ALL', 'TODO', 'FIXME', 'HACK', 'XXX', 'shortcut'];

export default function App() {
  const [targetPath, setTargetPath] = useState('');
  const [presets, setPresets] = useState<ConfigPreset[]>([]);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ActiveTab>('links');
  const [query, setQuery] = useState('');
  const [debtKind, setDebtKind] = useState('ALL');
  const abortRef = useRef<AbortController | null>(null);

  async function runScan(pathToScan: string) {
    const trimmed = pathToScan.trim();
    if (!trimmed) {
      setError('Enter a directory path inside your workspace to scan.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: trimmed }),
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
      setError('Could not reach the local BloodScan middleware.');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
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
        setTargetPath(cfg.defaultRoot);
        await runScan(cfg.defaultRoot);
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
    void runScan(targetPath);
  }

  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <svg
            className="brand-mark"
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
          >
            <rect width="36" height="36" rx="9" fill="#141413" />
            <path
              d="M18 7C18 7 10.5 16.2 10.5 21.5C10.5 25.6421 13.8579 29 18 29C22.1421 29 25.5 25.6421 25.5 21.5C25.5 16.2 18 7 18 7Z"
              fill="#B91C1C"
            />
            <circle cx="18" cy="22" r="3" fill="#F7F5F0" />
          </svg>
          <div>
            <h1 className="brand-title">BloodScan</h1>
            <p className="brand-sub">Codebase, Markdown link, and tech-debt diagnostic workbench</p>
          </div>
        </div>

        <div className="engine-badge" aria-live="polite">
          <span className={`engine-dot ${loading ? 'scanning' : ''}`} />
          <span>{loading ? 'Scanning via Blood…' : 'Blood v0.0.23 + React 19'}</span>
        </div>
      </header>

      <section className="scan-bar" aria-label="Target directory">
        <form className="scan-form" onSubmit={handleSubmit}>
          <label className="path-input-wrap">
            <FolderSearch size={17} strokeWidth={1.75} color="var(--ink-secondary)" />
            <input
              type="text"
              className="path-input"
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              placeholder="/path/to/repository"
              aria-label="Repository directory path"
            />
          </label>
          <button type="submit" className="scan-btn" disabled={loading}>
            <Play size={14} strokeWidth={2.2} />
            <span>{loading ? 'Scanning…' : 'Run Scan'}</span>
          </button>
        </form>

        {presets.length > 0 && (
          <div className="presets-row">
            <span className="presets-label">Quick targets:</span>
            {presets.map((preset) => (
              <button
                key={preset.path}
                type="button"
                className={`preset-pill ${targetPath === preset.path ? 'active' : ''}`}
                onClick={() => {
                  setTargetPath(preset.path);
                  void runScan(preset.path);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div role="alert" className="alert-banner">
          <div className="alert-left">
            <AlertCircle size={17} strokeWidth={2} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            className="preset-pill"
            onClick={() => void runScan(targetPath)}
          >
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
              <p>Select a target folder above to run the Blood analyzer.</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
