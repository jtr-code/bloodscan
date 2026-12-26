import type { ScanReport } from '../types';

export interface HealthScore {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  brokenPenalty: number;
  debtPenalty: number;
  sizePenalty: number;
}

const NOT_PRODUCT_CODE =
  /(^|\/)(tests?|__tests__|fixtures)\/|\.(test|spec)\.|_tests?\.\w+$|lock(\.json|\.yaml)?$|(^|\/)(CHANGELOG|History)\.md$/i;

export function computeHealthScore(report: ScanReport): HealthScore {
  const brokenPenalty = Math.min(45, report.broken_links.length * 8);

  const rawDebt = report.debt_items
    .filter((d) => !NOT_PRODUCT_CODE.test(d.file))
    .reduce((acc, item) => {
      return acc + (item.kind === 'FIXME' || item.kind === 'XXX' ? 4 : 1.5);
    }, 0);
  const debtPenalty = Math.min(35, Math.round(rawDebt));

  const oversizedCount = report.largest_files.filter(
    (f) => f.lines > 500 && !NOT_PRODUCT_CODE.test(f.path),
  ).length;
  const sizePenalty = Math.min(20, oversizedCount * 5);

  const score = Math.max(0, 100 - brokenPenalty - debtPenalty - sizePenalty);
  const grade: HealthScore['grade'] =
    score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';

  return { score, grade, brokenPenalty, debtPenalty, sizePenalty };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMdCell(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, "'");
}

export function buildMarkdownReport(report: ScanReport): string {
  const health = computeHealthScore(report);
  const lines: string[] = [
    '# BloodScan Audit Report',
    '',
    `- **Target:** \`${escapeMdCell(report.root)}\``,
    `- **Health Score:** **${health.score}/100 (Grade ${health.grade})**`,
    `- **Files Scanned:** ${report.total_files} (${report.total_lines.toLocaleString()} lines, ${report.skipped_files} skipped)`,
    `- **Broken Markdown Links:** ${report.broken_links.length}`,
    `- **Tech Debt Markers:** ${report.debt_items.length}`,
    `- **Scan Duration:** ${report.duration_ms} ms`,
    ...(report.truncated
      ? [
          `- **Partial Report:** scan limits reached (${report.broken_total ?? report.broken_links.length} broken links, ${report.debt_total ?? report.debt_items.length} debt markers found)`,
        ]
      : []),
    '',
  ];

  if (report.broken_links.length > 0) {
    lines.push('## Broken Markdown Links', '', '| File | Line | Text | Target |', '|---|---:|---|---|');
    for (const b of report.broken_links) {
      lines.push(
        `| \`${escapeMdCell(b.file)}\` | ${b.line} | ${escapeMdCell(b.text) || '—'} | \`${escapeMdCell(b.target)}\` |`,
      );
    }
    lines.push('');
  }

  if (report.debt_items.length > 0) {
    lines.push('## Tech Debt Markers', '', '| File | Line | Kind | Snippet |', '|---|---:|---|---|');
    for (const d of report.debt_items) {
      lines.push(
        `| \`${escapeMdCell(d.file)}\` | ${d.line} | ${escapeMdCell(d.kind)} | \`${escapeMdCell(d.text)}\` |`,
      );
    }
    lines.push('');
  }

  lines.push('## Largest Files', '', '| Path | Ext | Lines |', '|---|---|---:|');
  for (const f of report.largest_files) {
    lines.push(`| \`${escapeMdCell(f.path)}\` | ${escapeMdCell(f.ext)} | ${f.lines.toLocaleString()} |`);
  }

  return lines.join('\n');
}

const FREE_PREVIEW_ROW_CAP = 15;

export function buildHtmlAuditReport(
  report: ScanReport,
  preparedFor = '',
  opts: { agencyPass?: boolean } = {},
): string {
  const agencyPass = opts.agencyPass === true;
  const health = computeHealthScore(report);
  const generated = new Date().toISOString().slice(0, 10);
  const partialNote = report.truncated
    ? `<p class="meta">Partial report: showing ${report.broken_links.length} of ${report.broken_total ?? report.broken_links.length} broken links and ${report.debt_items.length} of ${report.debt_total ?? report.debt_items.length} debt markers found before the scan limit.</p>`
    : '';
  const clientLine =
    agencyPass && preparedFor.trim()
      ? `<p class="meta">Prepared for <strong>${escapeHtml(preparedFor.trim())}</strong> · ${generated}</p>`
      : `<p class="meta">Generated ${generated}${agencyPass ? '' : ' · Free Preview (top 15 items per section)'}</p>`;

  const visibleBroken = agencyPass
    ? report.broken_links
    : report.broken_links.slice(0, FREE_PREVIEW_ROW_CAP);
  const visibleDebt = agencyPass
    ? report.debt_items
    : report.debt_items.slice(0, FREE_PREVIEW_ROW_CAP);

  const brokenRows = visibleBroken.length
    ? visibleBroken
        .map(
          (b) =>
            `<tr><td><code>${escapeHtml(b.file)}:${b.line}</code></td><td>${escapeHtml(b.text || '—')}</td><td><code>${escapeHtml(b.target)}</code></td></tr>`,
        )
        .join('')
    : '<tr><td colspan="3">No broken relative Markdown links detected.</td></tr>';

  const brokenExtra =
    !agencyPass && report.broken_links.length > FREE_PREVIEW_ROW_CAP
      ? `<p class="meta">+ ${report.broken_links.length - FREE_PREVIEW_ROW_CAP} more broken links omitted in Free Preview. Unlock Agency Pass for the full white-label export.</p>`
      : '';

  const debtRows = visibleDebt.length
    ? visibleDebt
        .map(
          (d) =>
            `<tr><td><code>${escapeHtml(d.file)}:${d.line}</code></td><td><span class="pill">${escapeHtml(d.kind)}</span></td><td><code>${escapeHtml(d.text)}</code></td></tr>`,
        )
        .join('')
    : '<tr><td colspan="3">No tech debt markers detected.</td></tr>';

  const debtExtra =
    !agencyPass && report.debt_items.length > FREE_PREVIEW_ROW_CAP
      ? `<p class="meta">+ ${report.debt_items.length - FREE_PREVIEW_ROW_CAP} more tech debt markers omitted in Free Preview. Unlock Agency Pass for the full white-label export.</p>`
      : '';

  const footerBanner = agencyPass
    ? ''
    : '<footer class="brand-footer">Generated by <strong>BloodScan Free Preview</strong> · Upgrade to Agency Pass for custom client covers, complete tables, and unbranded exports.</footer>';

  const fileRows = report.largest_files
    .map(
      (f) =>
        `<tr><td><code>${escapeHtml(f.path)}</code></td><td>${escapeHtml(f.ext)}</td><td class="num">${f.lines.toLocaleString()}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${
    agencyPass
      ? `Handover Audit — ${escapeHtml(preparedFor.trim() || report.root)}`
      : `BloodScan Audit — ${escapeHtml(report.root)}`
  }</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #141413; max-width: 920px; margin: 40px auto; padding: 0 24px; line-height: 1.5; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  h2 { margin: 28px 0 10px; font-size: 16px; border-bottom: 1px solid #ddd6c9; padding-bottom: 6px; }
  .meta { color: #57534e; margin: 0 0 20px; font-size: 13px; }
  .summary { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; border: 1px solid #ddd6c9; border-radius: 10px; padding: 14px; background: #faf8f5; }
  .k { font-size: 12px; color: #57534e; }
  .v { font-size: 20px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #ebe6dc; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #57534e; }
  code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; word-break: break-word; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; background: #efeae0; font-size: 11px; font-weight: 600; }
  .brand-footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #ddd6c9; font-size: 12px; color: #57534e; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
  <h1>Codebase Handover Audit</h1>
  ${clientLine}
  ${partialNote}
  <p class="meta">Repository: <code>${escapeHtml(report.root)}</code></p>
  <div class="summary">
    <div><div class="k">Health Score</div><div class="v">${health.score}/100 (${health.grade})</div></div>
    <div><div class="k">Files</div><div class="v">${report.total_files.toLocaleString()}</div></div>
    <div><div class="k">Lines</div><div class="v">${report.total_lines.toLocaleString()}</div></div>
    <div><div class="k">Broken Links</div><div class="v">${report.broken_links.length}</div></div>
    <div><div class="k">Debt Markers</div><div class="v">${report.debt_items.length}</div></div>
  </div>
  <h2>Broken Markdown Links</h2>
  <table><thead><tr><th>Location</th><th>Link Text</th><th>Missing Target</th></tr></thead><tbody>${brokenRows}</tbody></table>
  ${brokenExtra}
  <h2>Tech Debt Inventory</h2>
  <table><thead><tr><th>Location</th><th>Kind</th><th>Snippet</th></tr></thead><tbody>${debtRows}</tbody></table>
  ${debtExtra}
  <h2>Largest Files</h2>
  <table><thead><tr><th>Path</th><th>Ext</th><th class="num">Lines</th></tr></thead><tbody>${fileRows}</tbody></table>
  ${footerBanner}
</body>
</html>`;
}
