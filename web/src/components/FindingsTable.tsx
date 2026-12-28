import { Check, CheckCircle2, ChevronLeft, ChevronRight, Copy, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { analyzeAudit } from '../lib/auditReport';
import type { BrokenLink, DebtItem, ScanReport } from '../types';

export type ActiveTab = 'links' | 'debt' | 'files' | 'readiness';
const PAGE_SIZE = 100;

interface FindingsTableProps {
  tab: ActiveTab;
  report: ScanReport;
  query: string;
  debtKind: string;
}

function LocationButton({ file, line }: { file: string; line: number }) {
  const [copied, setCopied] = useState(false);
  const loc = `${file}:${line}`;

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(loc);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable in restricted contexts; ignore silently.
    }
  }

  return (
    <button
      type="button"
      className="loc-btn"
      onClick={handleCopy}
      title={`Copy ${loc}`}
    >
      <span className="loc-text">{loc}</span>
      {copied ? (
        <span className="inline-icon copy-pop">
          <Check size={13} strokeWidth={2} color="var(--ok)" aria-hidden="true" />
        </span>
      ) : (
        <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
  );
}

function PaginationBar({
  total,
  page,
  onPageChange,
}: {
  total: number;
  page: number;
  onPageChange: (next: number) => void;
}) {
  if (total <= PAGE_SIZE) return null;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const start = page * PAGE_SIZE + 1;
  const end = Math.min(total, (page + 1) * PAGE_SIZE);

  return (
    <div className="pagination-bar">
      <span className="pagination-info nums">
        Showing {start}–{end} of {total.toLocaleString()}
      </span>
      <div className="pagination-controls">
        <button
          type="button"
          className="preset-pill"
          disabled={page === 0}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={14} strokeWidth={2} aria-hidden="true" />
          <span>Previous</span>
        </button>
        <span className="pagination-page nums">
          Page {page + 1} / {totalPages}
        </span>
        <button
          type="button"
          className="preset-pill"
          disabled={page + 1 >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <span>Next</span>
          <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function filterBrokenLinks(items: BrokenLink[], q: string): BrokenLink[] {
  if (!q) return items;
  return items.filter(
    (item) =>
      item.file.toLowerCase().includes(q) ||
      item.target.toLowerCase().includes(q) ||
      item.text.toLowerCase().includes(q),
  );
}

export function filterDebtItems(items: DebtItem[], q: string, kind: string): DebtItem[] {
  return items.filter((item) => {
    if (kind !== 'ALL' && item.kind !== kind) return false;
    if (!q) return true;
    return (
      item.file.toLowerCase().includes(q) ||
      item.kind.toLowerCase().includes(q) ||
      item.text.toLowerCase().includes(q)
    );
  });
}

export function FindingsTable({ tab, report, query, debtKind }: FindingsTableProps) {
  const [page, setPage] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [tab, query, debtKind, report]);

  const normalizedQuery = query.trim().toLowerCase();

  const links = useMemo(
    () => filterBrokenLinks(report.broken_links, normalizedQuery),
    [report.broken_links, normalizedQuery],
  );
  const debtItems = useMemo(
    () => filterDebtItems(report.debt_items, normalizedQuery, debtKind),
    [report.debt_items, normalizedQuery, debtKind],
  );
  const maxExtLines = useMemo(
    () => Math.max(1, ...report.extensions.map((e) => e.lines)),
    [report.extensions],
  );
  const filteredFiles = useMemo(
    () =>
      report.largest_files.filter(
        (f) => !normalizedQuery || f.path.toLowerCase().includes(normalizedQuery),
      ),
    [report.largest_files, normalizedQuery],
  );
  const audit = useMemo(() => analyzeAudit(report), [report]);

  if (tab === 'links') {
    if (links.length === 0) {
      return (
        <div className="empty-state">
          <CheckCircle2 size={28} strokeWidth={1.75} color="var(--ok)" aria-hidden="true" />
          <p className="empty-title">
            {report.broken_links.length === 0
              ? 'No broken Markdown links found'
              : 'No broken links match your filter'}
          </p>
          <p>
            {report.broken_links.length === 0
              ? 'All relative Markdown paths resolve to existing files.'
              : 'Clear the search filter to see every broken link.'}
          </p>
        </div>
      );
    }

    const pageItems = links.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    return (
      <>
        <div tabIndex={0} role="region" aria-label="Broken Markdown links" className="table-scroll">
          <table className="data-table responsive-stack">
            <thead>
              <tr>
                <th scope="col">Location</th>
                <th scope="col">Link Text</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((item, idx) => (
                <tr key={`${item.file}:${item.line}:${item.target}:${idx}`}>
                  <td data-label="Location">
                    <LocationButton file={item.file} line={item.line} />
                  </td>
                  <td data-label="Link Text" className="wrap-cell">
                    {item.text || '—'}
                  </td>
                  <td data-label="Target" className="wrap-cell">
                    <span className="badge badge-danger">{item.target}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar total={links.length} page={page} onPageChange={setPage} />
      </>
    );
  }

  if (tab === 'debt') {
    if (debtItems.length === 0) {
      return (
        <div className="empty-state">
          <CheckCircle2 size={28} strokeWidth={1.75} color="var(--ok)" aria-hidden="true" />
          <p className="empty-title">
            {report.debt_items.length === 0
              ? 'No tech debt markers found'
              : 'No debt markers match your filter'}
          </p>
          <p>Checked for TODO, FIXME, HACK, XXX, and shortcut: annotations.</p>
        </div>
      );
    }

    const pageItems = debtItems.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    return (
      <>
        <div tabIndex={0} role="region" aria-label="Tech debt markers" className="table-scroll">
          <table className="data-table responsive-stack">
            <thead>
              <tr>
                <th scope="col">Location</th>
                <th scope="col">Kind</th>
                <th scope="col">Snippet</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((item, idx) => (
                <tr key={`${item.file}:${item.line}:${item.kind}:${idx}`}>
                  <td data-label="Location">
                    <LocationButton file={item.file} line={item.line} />
                  </td>
                  <td data-label="Kind">
                    <span
                      className={`badge ${
                        item.kind === 'SECRET' || item.kind === 'FIXME' || item.kind === 'XXX'
                          ? 'badge-danger'
                          : item.kind === 'shortcut'
                            ? 'badge-neutral'
                            : 'badge-warn'
                      }`}
                    >
                      {item.kind}
                    </span>
                  </td>
                  <td data-label="Snippet" className="snippet">
                    {item.text}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar total={debtItems.length} page={page} onPageChange={setPage} />
      </>
    );
  }

  if (tab === 'readiness') {
    const verdictClass =
      audit.verdict === 'Ready for Handover'
        ? 'badge-ok'
        : audit.verdict === 'Fix Blockers First'
          ? 'badge-danger'
          : 'badge-warn';

    return (
      <div className="readiness-wrap">
        <div className="readiness-summary">
          <div className="readiness-verdict-row">
            <span className={`badge ${verdictClass}`}>{audit.verdict}</span>
            <span className="readiness-score nums">
              {audit.score}/100 (Grade {audit.grade})
            </span>
          </div>
          <p className="readiness-penalties nums">
            Penalties: -{audit.secretPenalty} secrets · -{audit.brokenPenalty} broken links · -
            {audit.debtPenalty} debt density · -{audit.sizePenalty} modules &gt;500 lines · -
            {audit.hygienePenalty} missing essentials
          </p>
          <p className="readiness-cli">
            <ShieldAlert size={14} strokeWidth={2} aria-hidden="true" />
            <span>
              Auditing private client code? Run locally with zero network upload:{' '}
              <code>./engine/bloodscan /path/to/repo --json</code>
            </span>
          </p>
        </div>

        <div className="files-grid">
          <div className="files-col">
            <h2 className="col-heading">Handover Readiness Checklist</h2>
            <div tabIndex={0} role="region" aria-label="Handover readiness checklist" className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Check</th>
                    <th scope="col">Status</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.checklist.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.label}</strong>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            item.status === 'pass'
                              ? 'badge-ok'
                              : item.status === 'fail'
                                ? 'badge-danger'
                                : 'badge-warn'
                          }`}
                        >
                          {item.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="wrap-cell">{item.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="files-col">
            <h2 className="col-heading">Prioritized Remediation Plan</h2>
            <div tabIndex={0} role="region" aria-label="Prioritized remediation plan" className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Priority</th>
                    <th scope="col">Action</th>
                    <th scope="col">Why It Matters</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.remediation.map((step) => (
                    <tr key={`${step.priority}:${step.title}`}>
                      <td>
                        <span
                          className={`badge ${
                            step.priority === 'P0'
                              ? 'badge-danger'
                              : step.priority === 'P1'
                                ? 'badge-warn'
                                : 'badge-neutral'
                          }`}
                        >
                          {step.priority}
                        </span>
                      </td>
                      <td>
                        <strong>{step.title}</strong>
                      </td>
                      <td className="wrap-cell">{step.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="files-grid">
      <div className="files-col">
        <h2 className="col-heading">Languages &amp; Extensions</h2>
        <div tabIndex={0} role="region" aria-label="Languages and extensions" className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Ext</th>
                <th scope="col">Files</th>
                <th scope="col">Lines</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {report.extensions.slice(0, 50).map((ext) => (
                <tr key={ext.ext}>
                  <td className="mono">{ext.ext}</td>
                  <td className="nums">{ext.files.toLocaleString()}</td>
                  <td className="nums">{ext.lines.toLocaleString()}</td>
                  <td>
                    <div className="bar-track" aria-hidden="true">
                      <div
                        className="bar-fill"
                        style={{
                          transform: `scaleX(${Math.max(0.04, ext.lines / maxExtLines)})`,
                        }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="files-col">
        <h2 className="col-heading">Largest Files (Top 15)</h2>
        <div tabIndex={0} role="region" aria-label="Largest files" className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Path</th>
                <th scope="col">Ext</th>
                <th scope="col">Lines</th>
              </tr>
            </thead>
            <tbody>
              {filteredFiles.length === 0 ? (
                <tr>
                  <td colSpan={3} className="empty-state">
                    No files match your filter.
                  </td>
                </tr>
              ) : (
                filteredFiles.map((file) => (
                  <tr key={file.path}>
                    <td className="mono wrap-cell">{file.path}</td>
                    <td>
                      <span className="badge badge-neutral">{file.ext}</span>
                    </td>
                    <td className="nums">{file.lines.toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
