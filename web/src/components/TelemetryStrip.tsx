import { useSettleEffect } from '../lib/motion';
import { analyzeAudit } from '../lib/auditReport';
import type { ScanReport } from '../types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TelemetryStrip({ report }: { report: ScanReport | null }) {
  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;
  const audit = report ? analyzeAudit(report) : null;
  const metricKey = report
    ? `${report.root}:${report.total_files}:${report.total_lines}:${brokenCount}:${debtCount}`
    : 'idle';

  const stripRef = useSettleEffect(metricKey, { y: 4, duration: 200, startOpacity: 0.4 });

  return (
    <section ref={stripRef} aria-label="Scan summary" className="telemetry-strip">
      <div className="telemetry-cell">
        <div className="telemetry-label">Health Score</div>
        <div
          className={`telemetry-value ${
            audit ? (audit.score >= 85 ? 'ok' : audit.score >= 65 ? 'amber' : 'warn') : ''
          }`}
        >
          {audit ? `${audit.score}/100` : '—'}
        </div>
        <div className="telemetry-sub">
          {audit ? `Grade ${audit.grade} (${report?.duration_ms ?? 0} ms)` : 'Waiting for scan'}
        </div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Files Scanned</div>
        <div className="telemetry-value">{report ? report.total_files.toLocaleString() : '—'}</div>
        <div className="telemetry-sub nums">
          {report ? `${report.skipped_files} skipped` : 'UTF-8 text'}
        </div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Lines of Code</div>
        <div className="telemetry-value">{report ? report.total_lines.toLocaleString() : '—'}</div>
        <div className="telemetry-sub nums">{report ? formatBytes(report.total_bytes) : 'Size'}</div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Broken Links</div>
        <div className={`telemetry-value ${report ? (brokenCount > 0 ? 'warn' : 'ok') : ''}`}>
          {report ? brokenCount.toLocaleString() : '—'}
        </div>
        <div className="telemetry-sub">Relative Markdown targets</div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Tech Debt &amp; Secrets</div>
        <div
          className={`telemetry-value ${
            audit ? (audit.secretCount > 0 ? 'warn' : debtCount > 0 ? 'amber' : 'ok') : ''
          }`}
        >
          {report ? debtCount.toLocaleString() : '—'}
        </div>
        <div className="telemetry-sub">
          {audit && audit.secretCount > 0
            ? `${audit.secretCount} exposed secret(s) detected`
            : 'SECRET, TODO, FIXME, HACK'}
        </div>
      </div>
    </section>
  );
}
