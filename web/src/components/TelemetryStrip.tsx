import { motion } from 'motion/react';
import { computeHealthScore } from '../lib/auditReport';
import type { ScanReport } from '../types';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const KPI_DELAYS = [0, 0.028, 0.052, 0.07, 0.082];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TelemetryStrip({ report }: { report: ScanReport | null }) {
  const brokenCount = report?.broken_links.length ?? 0;
  const debtCount = report?.debt_items.length ?? 0;
  const health = report ? computeHealthScore(report) : null;
  const metricKey = report
    ? `${report.root}:${report.total_files}:${report.total_lines}:${brokenCount}:${debtCount}`
    : 'idle';

  return (
    <section aria-label="Scan summary" className="telemetry-strip">
      <motion.div
        className="telemetry-cell"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: KPI_DELAYS[0], ease: EASE_OUT }}
      >
        <div className="telemetry-label">Health Score</div>
        <motion.div
          key={`score-${metricKey}`}
          initial={{ opacity: 0.2, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className={`telemetry-value ${
            health ? (health.score >= 85 ? 'ok' : health.score >= 65 ? 'amber' : 'warn') : ''
          }`}
        >
          {health ? `${health.score}/100` : '—'}
        </motion.div>
        <div className="telemetry-sub">
          {health ? `Grade ${health.grade} (${report?.duration_ms ?? 0} ms)` : 'Waiting for scan'}
        </div>
      </motion.div>

      <motion.div
        className="telemetry-cell"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: KPI_DELAYS[1], ease: EASE_OUT }}
      >
        <div className="telemetry-label">Files Scanned</div>
        <motion.div
          key={`files-${metricKey}`}
          initial={{ opacity: 0.2, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="telemetry-value"
        >
          {report ? report.total_files.toLocaleString() : '—'}
        </motion.div>
        <div className="telemetry-sub nums">
          {report ? `${report.skipped_files} skipped` : 'UTF-8 text'}
        </div>
      </motion.div>

      <motion.div
        className="telemetry-cell"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: KPI_DELAYS[2], ease: EASE_OUT }}
      >
        <div className="telemetry-label">Lines of Code</div>
        <motion.div
          key={`lines-${metricKey}`}
          initial={{ opacity: 0.2, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="telemetry-value"
        >
          {report ? report.total_lines.toLocaleString() : '—'}
        </motion.div>
        <div className="telemetry-sub nums">{report ? formatBytes(report.total_bytes) : 'Size'}</div>
      </motion.div>

      <motion.div
        className="telemetry-cell"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: KPI_DELAYS[3], ease: EASE_OUT }}
      >
        <div className="telemetry-label">Broken Links</div>
        <motion.div
          key={`broken-${metricKey}`}
          initial={{ opacity: 0.2, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className={`telemetry-value ${report ? (brokenCount > 0 ? 'warn' : 'ok') : ''}`}
        >
          {report ? brokenCount.toLocaleString() : '—'}
        </motion.div>
        <div className="telemetry-sub">Relative Markdown targets</div>
      </motion.div>

      <motion.div
        className="telemetry-cell"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: KPI_DELAYS[4], ease: EASE_OUT }}
      >
        <div className="telemetry-label">Tech Debt Markers</div>
        <motion.div
          key={`debt-${metricKey}`}
          initial={{ opacity: 0.2, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className={`telemetry-value ${report ? (debtCount > 0 ? 'amber' : 'ok') : ''}`}
        >
          {report ? debtCount.toLocaleString() : '—'}
        </motion.div>
        <div className="telemetry-sub">TODO, FIXME, HACK, XXX</div>
      </motion.div>
    </section>
  );
}
