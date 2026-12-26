import { Check, CheckCircle2, Copy } from 'lucide-react';
import { useState } from 'react';
import type { BrokenLink, DebtItem, ScanReport } from '../types';

export type ActiveTab = 'links' | 'debt' | 'files';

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
      <span>{loc}</span>
      {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={12} strokeWidth={1.75} />}
    </button>
  );
}

function filterBrokenLinks(items: BrokenLink[], q: string): BrokenLink[] {
  if (!q) return items;
  return items.filter(
    (item) =>
      item.file.toLowerCase().includes(q) ||
      item.target.toLowerCase().includes(q) ||
      item.text.toLowerCase().includes(q),
  );
}

function filterDebtItems(items: DebtItem[], q: string, kind: string): DebtItem[] {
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
  const normalizedQuery = query.trim().toLowerCase();

  if (tab === 'links') {
    const links = filterBrokenLinks(report.broken_links, normalizedQuery);
    if (links.length === 0) {
      return (
        <div className="empty-state">
          <CheckCircle2 size={28} strokeWidth={1.75} color="var(--ok)" />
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

    return (
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Location</th>
              <th>Link Text</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {links.map((item, idx) => (
              <tr key={`${item.file}:${item.line}:${item.target}:${idx}`}>
                <td>
                  <LocationButton file={item.file} line={item.line} />
                </td>
                <td>{item.text || '—'}</td>
                <td>
                  <span className="badge badge-danger">{item.target}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === 'debt') {
    const items = filterDebtItems(report.debt_items, normalizedQuery, debtKind);
    if (items.length === 0) {
      return (
        <div className="empty-state">
          <CheckCircle2 size={28} strokeWidth={1.75} color="var(--ok)" />
          <p className="empty-title">
            {report.debt_items.length === 0
              ? 'No tech debt markers found'
              : 'No debt markers match your filter'}
          </p>
          <p>Checked for TODO, FIXME, HACK, XXX, and shortcut: annotations.</p>
        </div>
      );
    }

    return (
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Location</th>
              <th>Kind</th>
              <th>Snippet</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr key={`${item.file}:${item.line}:${item.kind}:${idx}`}>
                <td>
                  <LocationButton file={item.file} line={item.line} />
                </td>
                <td>
                  <span
                    className={`badge ${
                      item.kind === 'FIXME' || item.kind === 'XXX'
                        ? 'badge-danger'
                        : item.kind === 'shortcut'
                          ? 'badge-neutral'
                          : 'badge-warn'
                    }`}
                  >
                    {item.kind}
                  </span>
                </td>
                <td className="snippet">{item.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const maxExtLines = Math.max(1, ...report.extensions.map((e) => e.lines));
  const filteredFiles = report.largest_files.filter(
    (f) => !normalizedQuery || f.path.toLowerCase().includes(normalizedQuery),
  );

  return (
    <div className="files-grid">
      <div className="files-col">
        <h2 className="col-heading">Languages &amp; Extensions</h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Ext</th>
                <th>Files</th>
                <th>Lines</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              {report.extensions.map((ext) => (
                <tr key={ext.ext}>
                  <td className="mono">{ext.ext}</td>
                  <td className="nums">{ext.files}</td>
                  <td className="nums">{ext.lines.toLocaleString()}</td>
                  <td>
                    <div className="bar-track" aria-hidden="true">
                      <div
                        className="bar-fill"
                        style={{ width: `${Math.max(4, Math.round((ext.lines / maxExtLines) * 100))}%` }}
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
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Path</th>
                <th>Ext</th>
                <th>Lines</th>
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
                    <td className="mono">{file.path}</td>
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
