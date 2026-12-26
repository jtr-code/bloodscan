import { CheckCircle2, Download, FileText, KeyRound, Lock, Printer, X } from 'lucide-react';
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
  stripeCheckoutEnabled: boolean;
  agencyUnlocked: boolean;
  onLicenseUnlocked: (licenseKey: string) => void;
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

async function closeTopLayer(dialog: HTMLDialogElement) {
  if (!dialog.open || dialog.hasAttribute('data-closing')) return;
  dialog.removeAttribute('data-open');
  dialog.setAttribute('data-closing', 'true');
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

export function ExportModal({
  report,
  checkoutUrl,
  stripeCheckoutEnabled,
  agencyUnlocked,
  onLicenseUnlocked,
  onClose,
}: ExportModalProps) {
  const [preparedFor, setPreparedFor] = useState('');
  const [licenseInput, setLicenseInput] = useState('');
  const [licenseError, setLicenseError] = useState<string | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();
  const health = computeHealthScore(report);

  const requestClose = () => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    void closeTopLayer(dialog);
  };

  async function handleStartCheckout() {
    setCheckoutBusy(true);
    setLicenseError(null);
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setLicenseError(data.error ?? 'Unable to open Stripe Checkout.');
        return;
      }
      window.location.assign(data.url);
    } catch {
      setLicenseError('Could not connect to Stripe Checkout.');
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function handleVerifyLicense(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = licenseInput.trim();
    if (!trimmed) {
      setLicenseError('Paste your Agency Pass license key.');
      return;
    }
    setVerifyBusy(true);
    setLicenseError(null);
    try {
      const res = await fetch('/api/license/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ license: trimmed }),
      });
      const data = (await res.json()) as { valid?: boolean; error?: string };
      if (!res.ok || !data.valid) {
        setLicenseError(data.error ?? 'Invalid Agency Pass license key.');
        return;
      }
      onLicenseUnlocked(trimmed);
      setLicenseInput('');
    } catch {
      setLicenseError('Unable to verify license key.');
    } finally {
      setVerifyBusy(false);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.removeAttribute('data-closing');
    if (!dialog.open) {
      dialog.showModal();
    }
    let cancelled = false;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!cancelled && dialog.open && !dialog.hasAttribute('data-closing')) {
          dialog.setAttribute('data-open', 'true');
        }
      });
    });

    const onCancel = (e: Event) => {
      e.preventDefault();
      void closeTopLayer(dialog);
    };
    dialog.addEventListener('cancel', onCancel);

    if ('closedBy' in HTMLDialogElement.prototype) {
      return () => {
        cancelled = true;
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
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
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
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
            <span>
              Client or project label {agencyUnlocked ? '(included on cover)' : '(Agency Pass)'}
            </span>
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
                  buildHtmlAuditReport(report, preparedFor, { agencyPass: agencyUnlocked }),
                  'text/html;charset=utf-8',
                )
              }
            >
              <Download size={14} strokeWidth={2} aria-hidden="true" />
              <span>
                {agencyUnlocked
                  ? 'Download White-Label HTML / Print PDF'
                  : 'Download Free Preview HTML'}
              </span>
            </button>
          </div>

          {agencyUnlocked ? (
            <div className="upgrade-box upgrade-active">
              <div className="upgrade-head">
                <CheckCircle2 size={16} strokeWidth={2} color="var(--ok)" aria-hidden="true" />
                <strong>Agency Audit Pass Active</strong>
              </div>
              <p className="upgrade-copy">
                White-label client cover, unlimited findings rows, and unbranded Print-to-PDF export
                are unlocked on this browser.
              </p>
            </div>
          ) : (
            <div className="upgrade-box">
              <div className="upgrade-head">
                <Lock size={15} strokeWidth={2} color="var(--blood)" aria-hidden="true" />
                <strong>Agency Audit Pass — $49 one-time</strong>
              </div>
              <p className="upgrade-copy">
                Removes BloodScan Free Preview branding &amp; 15-row cap, adds custom client cover
                details, and unlocks unlimited commercial handover reports.
              </p>
              <div className="upgrade-actions">
                {stripeCheckoutEnabled ? (
                  <button
                    type="button"
                    className="scan-btn"
                    onClick={() => void handleStartCheckout()}
                    disabled={checkoutBusy}
                  >
                    <Printer size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{checkoutBusy ? 'Redirecting…' : 'Get Agency Pass ($49)'}</span>
                  </button>
                ) : checkoutUrl ? (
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
                    Set <code>STRIPE_SECRET_KEY</code> + <code>STRIPE_PRICE_ID</code> or{' '}
                    <code>BLOODSCAN_CHECKOUT_URL</code> to enable live Checkout.
                  </span>
                )}
                <button type="button" className="preset-pill" onClick={requestClose}>
                  Continue with Free
                </button>
              </div>

              <form className="license-form" onSubmit={(e) => void handleVerifyLicense(e)}>
                <label className="license-label">
                  <KeyRound size={13} strokeWidth={2} aria-hidden="true" />
                  <input
                    type="text"
                    className="modal-input license-input"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="Have a BSPRO license key? Paste to unlock"
                    aria-label="Agency Pass license key"
                  />
                </label>
                <button type="submit" className="preset-pill" disabled={verifyBusy}>
                  {verifyBusy ? 'Checking…' : 'Unlock'}
                </button>
              </form>
              {licenseError && (
                <p role="alert" className="license-error">
                  {licenseError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
