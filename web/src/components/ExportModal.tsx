import { Download, FileText, Lock, Printer, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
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

let topLayerExitSupported: boolean | null = null;

function supportsTopLayerExit(): boolean {
  if (topLayerExitSupported !== null) return topLayerExitSupported;
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
    topLayerExitSupported = false;
    return false;
  }
  topLayerExitSupported =
    CSS.supports('overlay', 'auto') && CSS.supports('transition-behavior', 'allow-discrete');
  return topLayerExitSupported;
}

async function closeTopLayer(dialog: HTMLDialogElement) {
  if (!dialog.open) return;
  if (supportsTopLayerExit()) {
    dialog.close();
    return;
  }
  if (dialog.hasAttribute('data-closing')) return;
  dialog.setAttribute('data-closing', '');
  if (typeof dialog.getAnimations === 'function') {
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.allSettled(animations.map((anim) => anim.finished));
    }
  }
  dialog.removeAttribute('data-closing');
  if (dialog.open) {
    dialog.close();
  }
}

export function ExportModal({ report, checkoutUrl, onClose }: ExportModalProps) {
  const [preparedFor, setPreparedFor] = useState('');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();
  const health = computeHealthScore(report);

  const requestClose = () => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    void closeTopLayer(dialog);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.removeAttribute('data-closing');
    if (!dialog.open) {
      dialog.showModal();
    }

    const onCancel = (e: Event) => {
      if (!supportsTopLayerExit()) {
        e.preventDefault();
        void closeTopLayer(dialog);
      }
    };
    dialog.addEventListener('cancel', onCancel);

    // Fallback light-dismiss for browsers without native <dialog closedby="any"> (Safari).
    if ('closedBy' in HTMLDialogElement.prototype) {
      return () => {
        dialog.removeEventListener('cancel', onCancel);
      };
    }

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutsideRef.current = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutsideRef.current && isOutside(e)) {
        void closeTopLayer(dialog);
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const safeSlug = report.root.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '') || 'repo';

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h1 id={titleId} className="modal-title">
              Export Handover Audit Report
            </h1>
            <p className="modal-sub">
              Health Score: <strong>{health.score}/100 (Grade {health.grade})</strong> ·{' '}
              {report.broken_links.length} broken links · {report.debt_items.length} debt markers
            </p>
          </div>
          <button
            type="button"
            className="icon-close"
            onClick={requestClose}
            aria-label="Close export dialog"
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          <label className="field-label">
            <span>Client or project label (optional)</span>
            <input
              type="text"
              autoFocus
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
              <FileText size={14} strokeWidth={1.85} aria-hidden="true" />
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
              <Download size={14} strokeWidth={2} aria-hidden="true" />
              <span>Download Client HTML / Print PDF</span>
            </button>
          </div>

          <div className="upgrade-box">
            <div className="upgrade-head">
              <Lock size={15} strokeWidth={2} color="var(--blood)" aria-hidden="true" />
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
                  <Printer size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Get Agency Pass ($49)</span>
                </a>
              ) : (
                <span className="upgrade-hint">
                  Set <code>BLOODSCAN_CHECKOUT_URL</code> to link your Stripe Checkout Session.
                </span>
              )}
              <button
                type="button"
                className="preset-pill"
                onClick={requestClose}
              >
                Continue with Free
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
