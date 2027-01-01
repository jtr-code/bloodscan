import { describe, expect, it } from 'vitest';
import type { ScanReport } from '../types';
import {
  analyzeAudit,
  buildHtmlAuditReport,
  buildMarkdownReport,
} from './auditReport';

const cleanReport: ScanReport = {
  root: 'jtr-code/bloodscan',
  duration_ms: 3,
  total_files: 20,
  total_lines: 1200,
  total_bytes: 42000,
  skipped_files: 0,
  broken_links: [],
  debt_items: [],
  extensions: [{ ext: 'ts', files: 10, lines: 800, bytes: 28000 }],
  largest_files: [{ path: 'src/App.tsx', lines: 200, bytes: 6000, ext: 'ts' }],
};

const riskyReport: ScanReport = {
  ...cleanReport,
  broken_links: [
    { file: 'README.md', line: 5, text: '<script>x</script>', target: './dead.md' },
  ],
  debt_items: [
    { file: 'src/api.ts', line: 12, kind: 'FIXME', text: '// FIXME: <img src=x onerror=alert(1)>' },
    { file: 'src/ui.ts', line: 3, kind: 'TODO', text: '// TODO: cleanup' },
  ],
  largest_files: [{ path: 'src/monolith.ts', lines: 900, bytes: 32000, ext: 'ts' }],
};

describe('analyzeAudit scoring', () => {
  it('returns 100 / Grade A for a clean repository', () => {
    const res = analyzeAudit(cleanReport);
    expect(res.score).toBe(100);
    expect(res.grade).toBe('A');
    expect(res.brokenPenalty).toBe(0);
    expect(res.debtPenalty).toBe(0);
    expect(res.sizePenalty).toBe(0);
  });

  it('deducts points for broken links, debt markers, and >500-line files', () => {
    const res = analyzeAudit(riskyReport);
    expect(res.score).toBeLessThan(90);
    expect(res.brokenPenalty).toBeGreaterThan(0);
    expect(res.debtPenalty).toBeGreaterThan(0);
    expect(res.sizePenalty).toBeGreaterThan(0);
  });
});

describe('audit report builders', () => {
  it('builds a clean Markdown summary with escaped pipes and HTML tags', () => {
    const injected: ScanReport = {
      ...riskyReport,
      broken_links: [
        { file: 'docs/a.md', line: 2, text: 'A | B <img src=x>\nnewline', target: './dead|pipe.md' },
      ],
    };
    const md = buildMarkdownReport(injected);
    expect(md).toContain('# BloodScan Audit Report');
    expect(md).toContain('A \\| B &lt;img src=x&gt; newline');
    expect(md).toContain('./dead\\|pipe.md');
    expect(md).toContain('FIXME');
  });

  it('escapes untrusted repo text in downloadable HTML reports to prevent XSS', () => {
    const html = buildHtmlAuditReport(riskyReport);
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('BloodScan Free Preview');
  });

  it('caps free HTML previews at 15 rows and unlocks white-label exports with Agency Pass', () => {
    const manyLinks = Array.from({ length: 20 }, (_, i) => ({
      file: `docs/f-${i}.md`,
      line: i + 1,
      text: `Link ${i}`,
      target: `./missing-${i}.md`,
    }));
    const largeReport: ScanReport = { ...riskyReport, broken_links: manyLinks };

    const freeHtml = buildHtmlAuditReport(largeReport, 'Acme Client', { agencyPass: false });
    expect(freeHtml).toContain('+ 5 more broken links omitted in Free Preview');
    expect(freeHtml).not.toContain('Prepared for <strong>Acme Client</strong>');
    expect(freeHtml).not.toContain('Executive Remediation Plan</h2>');
    expect(freeHtml).toContain('BloodScan Free Preview');

    const proHtml = buildHtmlAuditReport(largeReport, 'Acme Client', { agencyPass: true });
    expect(proHtml).not.toContain('omitted in Free Preview');
    expect(proHtml).not.toContain('BloodScan Free Preview');
    expect(proHtml).toContain('Prepared for <strong>Acme Client</strong>');
    expect(proHtml).toContain('./missing-19.md');
    expect(proHtml).toContain('<title>Handover Audit — Acme Client</title>');

    const partialMd = buildMarkdownReport({
      ...cleanReport,
      truncated: true,
      broken_total: 2400,
      debt_total: 3100,
    });
    expect(partialMd).toContain('Partial Report');
    expect(partialMd).toContain('2400 broken links');

    const secretReport: ScanReport = {
      ...cleanReport,
      debt_items: [
        { file: '.env', line: 1, kind: 'SECRET', text: '[REDACTED] Committed .env file' },
      ],
      handover: {
        has_readme: true,
        has_license: false,
        has_env_example: false,
        has_ci: false,
        has_tests: true,
        has_lockfile: true,
        exposed_secrets: 1,
      },
    };
    const audit = analyzeAudit(secretReport);
    expect(audit.verdict).toBe('Fix Blockers First');
    expect(audit.secretPenalty).toBe(25);
    expect(audit.score).toBeLessThanOrEqual(59);
    expect(audit.remediation[0]?.priority).toBe('P0');

    const truncatedCleanAudit = analyzeAudit({
      ...cleanReport,
      truncated: true,
      handover: {
        has_readme: true,
        has_license: true,
        has_env_example: true,
        has_ci: true,
        has_tests: true,
        has_lockfile: true,
        exposed_secrets: 0,
      },
    });
    expect(truncatedCleanAudit.verdict).toBe('Needs Cleanup');
    expect(truncatedCleanAudit.checklist.find((c) => c.id === 'secrets')?.status).toBe('warn');
    expect(truncatedCleanAudit.checklist.find((c) => c.id === 'links')?.status).toBe('warn');

    const execHtml = buildHtmlAuditReport(secretReport, 'ClientCo', { agencyPass: true });
    expect(execHtml).toContain('Executive Remediation Plan');
    expect(execHtml).toContain('Handover Readiness Checklist');
    expect(execHtml).toContain('Scope &amp; Methodology');
    expect(execHtml).toContain('does not scan git history');
  });
});
