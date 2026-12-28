import type { ScanReport } from '../types';

export interface HealthScore {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  brokenPenalty: number;
  debtPenalty: number;
  sizePenalty: number;
}

export interface AuditChecklistItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface RemediationItem {
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  detail: string;
}

export interface AuditAnalysis {
  score: number;
  grade: HealthScore['grade'];
  verdict: 'Ready for Handover' | 'Fix Blockers First' | 'Needs Cleanup';
  brokenPenalty: number;
  debtPenalty: number;
  sizePenalty: number;
  secretPenalty: number;
  hygienePenalty: number;
  checklist: AuditChecklistItem[];
  remediation: RemediationItem[];
  secretCount: number;
  oversizedProductFiles: number;
  productDebtCount: number;
}

const NOT_PRODUCT_CODE =
  /(^|\/)(tests?|__tests__|fixtures)\/|\.(test|spec)\.|_tests?\.\w+$|lock(\.json|\.yaml)?$|(^|\/)(CHANGELOG|History)\.md$/i;

function scoreToGrade(score: number): HealthScore['grade'] {
  return score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
}

export function analyzeAudit(report: ScanReport): AuditAnalysis {
  const secretCount = Math.max(
    report.handover?.exposed_secrets ?? 0,
    report.debt_items.filter((d) => d.kind === 'SECRET').length,
  );
  const secretPenalty = Math.min(45, secretCount * 25);

  // Normalize link penalty lightly by repo scale so huge doc sites aren't crushed for 1 typo.
  const brokenTotal = report.broken_total ?? report.broken_links.length;
  const linkScale = report.total_files > 200 ? 0.5 : 1;
  const brokenPenalty = Math.min(35, Math.round(brokenTotal * 8 * linkScale));

  const productDebtItems = report.debt_items.filter(
    (d) => d.kind !== 'SECRET' && !NOT_PRODUCT_CODE.test(d.file),
  );
  const rawDebt = productDebtItems.reduce((acc, item) => {
    return acc + (item.kind === 'FIXME' || item.kind === 'XXX' ? 4 : 1.5);
  }, 0);
  // Density scaling above 10k LOC stops large monorepos from failing solely on absolute count.
  const klocFactor = Math.max(1, report.total_lines / 10_000);
  const debtPenalty = Math.min(30, Math.round(rawDebt / klocFactor));

  const oversizedProductFiles = report.largest_files.filter(
    (f) => f.lines > 500 && !NOT_PRODUCT_CODE.test(f.path),
  ).length;
  const sizePenalty = Math.min(20, oversizedProductFiles * 5);

  const h = report.handover;
  const missingEssentialCount = h
    ? Number(!h.has_readme) + Number(!h.has_license) + Number(!h.has_tests) + Number(!h.has_ci)
    : 0;
  const hygienePenalty = Math.min(12, missingEssentialCount * 3);

  const score = Math.max(
    0,
    100 - secretPenalty - brokenPenalty - debtPenalty - sizePenalty - hygienePenalty,
  );
  const grade = scoreToGrade(score);
  const verdict: AuditAnalysis['verdict'] =
    secretCount > 0 || score < 60
      ? 'Fix Blockers First'
      : score >= 85 && brokenTotal === 0
        ? 'Ready for Handover'
        : 'Needs Cleanup';

  const checklist: AuditChecklistItem[] = [
    {
      id: 'secrets',
      label: 'Exposed Secrets & .env Files',
      status: secretCount === 0 ? 'pass' : 'fail',
      detail:
        secretCount === 0
          ? 'No committed .env files or live key signatures detected.'
          : `${secretCount} exposed secret pattern(s) found — rotate keys immediately.`,
    },
    {
      id: 'links',
      label: 'Relative Documentation Links',
      status: brokenTotal === 0 ? 'pass' : brokenTotal <= 3 ? 'warn' : 'fail',
      detail:
        brokenTotal === 0
          ? 'All checked Markdown links resolve cleanly inside repository root.'
          : `${brokenTotal.toLocaleString()} broken relative link(s) across Markdown docs.`,
    },
    ...(h
      ? [
          {
            id: 'readme',
            label: 'Repository README',
            status: h.has_readme ? 'pass' : 'warn',
            detail: h.has_readme
              ? 'Top-level README documentation found.'
              : 'Missing top-level README.md explaining setup and usage.',
          } as AuditChecklistItem,
          {
            id: 'license',
            label: 'License File',
            status: h.has_license ? 'pass' : 'warn',
            detail: h.has_license
              ? 'License terms present at root.'
              : 'No LICENSE file found at root (clarify ownership before handover).',
          } as AuditChecklistItem,
          {
            id: 'env',
            label: 'Environment Template (.env.example)',
            status: h.has_env_example ? 'pass' : 'warn',
            detail: h.has_env_example
              ? 'Sample environment configuration template present.'
              : 'No .env.example / .env.sample found for required runtime config.',
          } as AuditChecklistItem,
          {
            id: 'ci',
            label: 'Automated CI Pipeline',
            status: h.has_ci ? 'pass' : 'warn',
            detail: h.has_ci
              ? 'CI workflow definitions detected.'
              : 'No GitHub Actions, GitLab CI, or CircleCI workflow detected.',
          } as AuditChecklistItem,
          {
            id: 'tests',
            label: 'Automated Test Suite',
            status: h.has_tests ? 'pass' : 'warn',
            detail: h.has_tests
              ? 'Test files detected in codebase.'
              : 'No test files matched standard test/spec naming patterns.',
          } as AuditChecklistItem,
          {
            id: 'lockfile',
            label: 'Dependency Lockfile',
            status: h.has_lockfile ? 'pass' : 'warn',
            detail: h.has_lockfile
              ? 'Deterministic lockfile present for reproducible builds.'
              : 'No package lockfile detected.',
          } as AuditChecklistItem,
        ]
      : []),
  ];

  const remediation: RemediationItem[] = [];
  if (secretCount > 0) {
    remediation.push({
      priority: 'P0',
      title: `Remove & rotate ${secretCount} exposed credential(s)`,
      detail: 'Purge committed .env or live API keys from git history and rotate compromised tokens before sharing.',
    });
  }
  if (brokenTotal > 0) {
    remediation.push({
      priority: 'P1',
      title: `Repair ${brokenTotal.toLocaleString()} broken Markdown link(s)`,
      detail: 'Fix stale relative paths in README and docs so onboarding and handover guides do not 404.',
    });
  }
  if (productDebtItems.length > 0) {
    const criticalDebt = productDebtItems.filter(
      (d) => d.kind === 'FIXME' || d.kind === 'XXX' || d.kind === 'HACK',
    ).length;
    remediation.push({
      priority: criticalDebt > 0 ? 'P1' : 'P2',
      title: `Review ${productDebtItems.length.toLocaleString()} source debt marker(s)`,
      detail:
        criticalDebt > 0
          ? `Prioritize ${criticalDebt} FIXME/XXX/HACK items that signal fragile production paths.`
          : 'Triage remaining TODO and shortcut annotations into tracked issues.',
    });
  }
  if (oversizedProductFiles > 0) {
    remediation.push({
      priority: 'P2',
      title: `Modularize ${oversizedProductFiles} file(s) exceeding 500 lines`,
      detail: 'Split large modules cleanly to reduce onboarding friction for the receiving engineering team.',
    });
  }
  if (h && (!h.has_readme || !h.has_env_example || !h.has_ci)) {
    const missing = [
      !h.has_readme ? 'README.md' : '',
      !h.has_env_example ? '.env.example' : '',
      !h.has_ci ? 'CI check workflow' : '',
    ].filter(Boolean);
    remediation.push({
      priority: 'P1',
      title: `Add missing handover essentials: ${missing.join(', ')}`,
      detail: 'Required baseline artifacts so the receiving team can build, configure, and verify the repository.',
    });
  }
  if (remediation.length === 0) {
    remediation.push({
      priority: 'P2',
      title: 'No critical hygiene blockers found',
      detail: 'Run your project test suite and tag a clean release commit prior to final delivery.',
    });
  }

  return {
    score,
    grade,
    verdict,
    brokenPenalty,
    debtPenalty,
    sizePenalty,
    secretPenalty,
    hygienePenalty,
    checklist,
    remediation,
    secretCount,
    oversizedProductFiles,
    productDebtCount: productDebtItems.length,
  };
}

export function computeHealthScore(report: ScanReport): HealthScore {
  const analysis = analyzeAudit(report);
  return {
    score: analysis.score,
    grade: analysis.grade,
    brokenPenalty: analysis.brokenPenalty,
    debtPenalty: analysis.debtPenalty + analysis.secretPenalty,
    sizePenalty: analysis.sizePenalty,
  };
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

export function buildPrSummaryComment(report: ScanReport): string {
  const audit = analyzeAudit(report);
  const brokenTotal = report.broken_total ?? report.broken_links.length;
  const debtTotal = report.debt_total ?? report.debt_items.length;
  const passedChecks = audit.checklist.filter((c) => c.status === 'pass').length;

  const lines = [
    `### Codebase Handover Audit — \`${escapeMdCell(report.root)}\``,
    '',
    `**Readiness Score:** **${audit.score}/100 (Grade ${audit.grade})** · **Verdict:** ${audit.verdict}`,
    '',
    '| Metric | Result | Penalty |',
    '|---|---:|---:|',
    `| Files Scanned | ${report.total_files.toLocaleString()} (${report.total_lines.toLocaleString()} lines) | — |`,
    `| Exposed Secrets | ${audit.secretCount} | -${audit.secretPenalty} |`,
    `| Broken Markdown Links | ${brokenTotal.toLocaleString()} | -${audit.brokenPenalty} |`,
    `| Tech Debt Markers | ${debtTotal.toLocaleString()} (${audit.productDebtCount} source) | -${audit.debtPenalty} |`,
    `| Oversized Modules (>500 lines) | ${audit.oversizedProductFiles} | -${audit.sizePenalty} |`,
    `| Handover Checklist | ${passedChecks}/${audit.checklist.length} passed | -${audit.hygienePenalty} |`,
    '',
    '**Top Priorities:**',
    ...audit.remediation.slice(0, 4).map((r) => `- **[${r.priority}]** ${escapeMdCell(r.title)} — ${escapeMdCell(r.detail)}`),
  ];

  return lines.join('\n');
}

export function buildMarkdownReport(report: ScanReport): string {
  const audit = analyzeAudit(report);
  const lines: string[] = [
    '# BloodScan Audit Report',
    '',
    `- **Target:** \`${escapeMdCell(report.root)}\``,
    `- **Health Score:** **${audit.score}/100 (Grade ${audit.grade})** — ${audit.verdict}`,
    `- **Files Scanned:** ${report.total_files} (${report.total_lines.toLocaleString()} lines, ${report.skipped_files} skipped)`,
    `- **Broken Markdown Links:** ${report.broken_links.length}`,
    `- **Tech Debt Markers:** ${report.debt_items.length}`,
    `- **Exposed Secrets:** ${audit.secretCount}`,
    `- **Scan Duration:** ${report.duration_ms} ms`,
    ...(report.truncated
      ? [
          `- **Partial Report:** scan limits reached (${report.broken_total ?? report.broken_links.length} broken links, ${report.debt_total ?? report.debt_items.length} debt markers found)`,
        ]
      : []),
    '',
    '## Prioritized Remediation Plan',
    '',
    ...audit.remediation.map((r) => `- **[${r.priority}] ${escapeMdCell(r.title)}:** ${escapeMdCell(r.detail)}`),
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
    lines.push('## Tech Debt & Security Markers', '', '| File | Line | Kind | Snippet |', '|---|---:|---|---|');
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
  const audit = analyzeAudit(report);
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
            `<tr><td><code>${escapeHtml(d.file)}:${d.line}</code></td><td><span class="pill ${d.kind === 'SECRET' ? 'pill-danger' : ''}">${escapeHtml(d.kind)}</span></td><td><code>${escapeHtml(d.text)}</code></td></tr>`,
        )
        .join('')
    : '<tr><td colspan="3">No tech debt or secret markers detected.</td></tr>';

  const debtExtra =
    !agencyPass && report.debt_items.length > FREE_PREVIEW_ROW_CAP
      ? `<p class="meta">+ ${report.debt_items.length - FREE_PREVIEW_ROW_CAP} more tech debt markers omitted in Free Preview. Unlock Agency Pass for the full white-label export.</p>`
      : '';

  const fileRows = report.largest_files
    .map(
      (f) =>
        `<tr><td><code>${escapeHtml(f.path)}</code></td><td>${escapeHtml(f.ext)}</td><td class="num">${f.lines.toLocaleString()}</td></tr>`,
    )
    .join('');

  const checklistRows = audit.checklist
    .map(
      (c) =>
        `<tr><td><strong>${escapeHtml(c.label)}</strong></td><td><span class="pill ${c.status === 'fail' ? 'pill-danger' : c.status === 'pass' ? 'pill-ok' : ''}">${c.status.toUpperCase()}</span></td><td>${escapeHtml(c.detail)}</td></tr>`,
    )
    .join('');

  const remediationRows = audit.remediation
    .map(
      (r) =>
        `<tr><td><span class="pill ${r.priority === 'P0' ? 'pill-danger' : ''}">${r.priority}</span></td><td><strong>${escapeHtml(r.title)}</strong></td><td>${escapeHtml(r.detail)}</td></tr>`,
    )
    .join('');

  const footerBanner = agencyPass
    ? ''
    : '<footer class="brand-footer">Generated by <strong>BloodScan Free Preview</strong> · Upgrade to Agency Pass for custom client covers, complete tables, and unbranded exports.</footer>';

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
  h2 { margin: 28px 0 10px; font-size: 16px; border-bottom: 1px solid #ddd6c9; padding-bottom: 6px; page-break-after: avoid; }
  .meta { color: #57534e; margin: 0 0 16px; font-size: 13px; }
  .verdict { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 14px; background: #efeae0; }
  .summary { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; border: 1px solid #ddd6c9; border-radius: 10px; padding: 14px; background: #faf8f5; }
  .k { font-size: 12px; color: #57534e; }
  .v { font-size: 20px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #ebe6dc; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #57534e; }
  code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; word-break: break-word; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; background: #efeae0; font-size: 11px; font-weight: 600; }
  .pill-danger { background: #fef2f2; color: #b91c1c; }
  .pill-ok { background: #dcfce7; color: #166534; }
  .brand-footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #ddd6c9; font-size: 12px; color: #57534e; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
  <h1>Codebase Handover Audit</h1>
  ${clientLine}
  ${partialNote}
  <p class="meta">Repository: <code>${escapeHtml(report.root)}</code></p>
  <span class="verdict">Verdict: ${escapeHtml(audit.verdict)} (${audit.score}/100 · Grade ${audit.grade})</span>
  <div class="summary">
    <div><div class="k">Readiness Score</div><div class="v">${audit.score}/100 (${audit.grade})</div></div>
    <div><div class="k">Files</div><div class="v">${report.total_files.toLocaleString()}</div></div>
    <div><div class="k">Lines</div><div class="v">${report.total_lines.toLocaleString()}</div></div>
    <div><div class="k">Broken Links</div><div class="v">${report.broken_links.length}</div></div>
    <div><div class="k">Debt &amp; Secrets</div><div class="v">${report.debt_items.length}</div></div>
  </div>
  <h2>Executive Remediation Plan</h2>
  <table><thead><tr><th>Priority</th><th>Action</th><th>Details</th></tr></thead><tbody>${remediationRows}</tbody></table>
  <h2>Handover Readiness Checklist</h2>
  <table><thead><tr><th>Control</th><th>Status</th><th>Finding</th></tr></thead><tbody>${checklistRows}</tbody></table>
  <h2>Broken Markdown Links</h2>
  <table><thead><tr><th>Location</th><th>Link Text</th><th>Missing Target</th></tr></thead><tbody>${brokenRows}</tbody></table>
  ${brokenExtra}
  <h2>Tech Debt &amp; Security Inventory</h2>
  <table><thead><tr><th>Location</th><th>Kind</th><th>Snippet</th></tr></thead><tbody>${debtRows}</tbody></table>
  ${debtExtra}
  <h2>Largest Files</h2>
  <table><thead><tr><th>Path</th><th>Ext</th><th class="num">Lines</th></tr></thead><tbody>${fileRows}</tbody></table>
  <h2>Scope &amp; Methodology</h2>
  <p class="meta">Scanned ${report.total_files.toLocaleString()} UTF-8 text files (${report.skipped_files.toLocaleString()} binary, symlink, or oversized &gt;2 MiB files skipped). Penalizes broken relative Markdown links (-${audit.brokenPenalty}), exposed credentials (-${audit.secretPenalty}), non-test debt density (-${audit.debtPenalty}), modules &gt;500 lines (-${audit.sizePenalty}), and missing baseline handover files (-${audit.hygienePenalty}).</p>
  ${footerBanner}
</body>
</html>`;
}
