import type { ScanReport } from '../types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TelemetryStrip({ report }: { report: ScanReport | null }) {
  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;

  return (
    <section aria-label="Scan summary" className="telemetry-strip">
      <div className="telemetry-cell">
        <div className="telemetry-label">Files Scanned</div>
        <div className="telemetry-value">{report ? report.total_files.toLocaleString() : '—'}</div>
        <div className="telemetry-sub nums">
          {report ? `${report.skipped_files} binary/skipped` : 'Waiting for scan'}
        </div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Lines of Code</div>
        <div className="telemetry-value">{report ? report.total_lines.toLocaleString() : '—'}</div>
        <div className="telemetry-sub nums">{report ? formatBytes(report.total_bytes) : 'UTF-8 text'}</div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Broken Links</div>
        <div className={`telemetry-value ${report ? (brokenCount > 0 ? 'warn' : 'ok') : ''}`}>
          {report ? brokenCount.toLocaleString() : '—'}
        </div>
        <div className="telemetry-sub">Relative Markdown targets</div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Tech Debt Markers</div>
        <div className={`telemetry-value ${report ? (debtCount > 0 ? 'amber' : 'ok') : ''}`}>
          {report ? debtCount.toLocaleString() : '—'}
        </div>
        <div className="telemetry-sub">TODO, FIXME, HACK, XXX</div>
      </div>

      <div className="telemetry-cell">
        <div className="telemetry-label">Blood Engine Time</div>
        <div className="telemetry-value mono">{report ? `${report.duration_ms} ms` : '—'}</div>
        <div className="telemetry-sub">Native release binary</div>
      </div>
    </section>
  );
}
