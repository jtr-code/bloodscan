import { Download, FileText, Lock, Printer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  buildHtmlAuditReport,
  buildMarkdownReport,
  computeHealthScore,
} from '../lib/auditReport';
import type { ScanReport } from '../types';

interface ExportModalProps {
  report: ScanReport;
  checkoutUrl: string;
  onClose: () => void;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportModal({ report, checkoutUrl, onClose }: ExportModalProps) {
  const [preparedFor, setPreparedFor] = useState('');
  const health = computeHealthScore(report);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const safeSlug = report.root.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '') || 'repo';

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 id="export-modal-title" className="modal-title">
              Export Handover Audit Report
            </h2>
            <p className="modal-sub">
              Health Score: <strong>{health.score}/100 (Grade {health.grade})</strong> ·{' '}
              {report.broken_links.length} broken links · {report.debt_items.length} debt markers
            </p>
          </div>
          <button type="button" className="icon-close" onClick={onClose} aria-label="Close export dialog">
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="modal-body">
          <label className="field-label">
            <span>Client or project label (optional)</span>
            <input
              type="text"
              className="modal-input"
              value={preparedFor}
              onChange={(e) => setPreparedFor(e.target.value)}
              placeholder="Acme Corp — Pre-Release Handover"
            />
          </label>

          <div className="export-actions">
            <button
              type="button"
              className="preset-pill"
              onClick={() =>
                triggerDownload(
                  `bloodscan-${safeSlug}.md`,
                  buildMarkdownReport(report),
                  'text/markdown;charset=utf-8',
                )
              }
            >
              <FileText size={14} strokeWidth={1.85} />
              <span>Download Markdown (Free)</span>
            </button>

            <button
              type="button"
              className="scan-btn"
              onClick={() =>
                triggerDownload(
                  `bloodscan-audit-${safeSlug}.html`,
                  buildHtmlAuditReport(report, preparedFor),
                  'text/html;charset=utf-8',
                )
              }
            >
              <Download size={14} strokeWidth={2} />
              <span>Download Client HTML / Print PDF</span>
            </button>
          </div>

          <div className="upgrade-box">
            <div className="upgrade-head">
              <Lock size={15} strokeWidth={2} color="var(--blood)" />
              <strong>Agency Audit Pass — $49 one-time</strong>
            </div>
            <p className="upgrade-copy">
              Removes BloodScan footer branding, adds custom client cover details, and supports
              unlimited commercial handover audits.
            </p>
            <div className="upgrade-actions">
              {checkoutUrl ? (
                <a
                  href={checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="scan-btn"
                >
                  <Printer size={14} strokeWidth={2} />
                  <span>Get Agency Pass ($49)</span>
                </a>
              ) : (
                <span className="upgrade-hint">
                  Set <code>BLOODSCAN_CHECKOUT_URL</code> to link your Stripe Checkout Session.
                </span>
              )}
              <button type="button" className="preset-pill" onClick={onClose}>
                Continue with Free
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
