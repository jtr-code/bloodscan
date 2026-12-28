import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { ScanConfig, ScanReport } from './types';

const mockConfig: ScanConfig = {
  defaultRoot: '/workspace/blood-prototype',
  allowRoot: '/workspace',
  presets: [
    { label: 'blood-prototype', path: '/workspace/blood-prototype' },
    { label: 'engine', path: '/workspace/blood-prototype/engine' },
  ],
};

const mockReport: ScanReport = {
  root: '/workspace/blood-prototype',
  duration_ms: 2,
  total_files: 12,
  total_lines: 640,
  total_bytes: 21480,
  skipped_files: 1,
  broken_links: [
    {
      file: 'docs/guide.md',
      line: 14,
      text: 'Architecture',
      target: './missing-arch.md',
    },
  ],
  debt_items: [
    {
      file: 'engine/scanner.blood',
      line: 22,
      kind: 'TODO',
      text: '// TODO: stream huge files incrementally',
    },
    {
      file: 'web/src/App.tsx',
      line: 8,
      kind: 'FIXME',
      text: '// FIXME: tighten retry backoff',
    },
  ],
  extensions: [
    { ext: 'blood', files: 6, lines: 420, bytes: 14000 },
    { ext: 'ts', files: 4, lines: 180, bytes: 6000 },
    { ext: 'md', files: 2, lines: 40, bytes: 1480 },
  ],
  largest_files: [
    { path: 'engine/scanner.blood', lines: 180, bytes: 5200, ext: 'blood' },
    { path: 'web/src/App.tsx', lines: 120, bytes: 4100, ext: 'ts' },
  ],
};

function installFetchMock(scanImpl?: (body: string, url: string) => Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/config')) {
      return new Response(JSON.stringify(mockConfig), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/api/scan') || url.endsWith('/api/scan-github')) {
      if (scanImpl) return scanImpl(String(init?.body ?? ''), url);
      return new Response(JSON.stringify(mockReport), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  });
}

describe('App', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads default config, runs initial scan, and renders broken links and tabs', async () => {
    installFetchMock();
    render(<App />);

    expect(await screen.findByText('./missing-arch.md')).toBeInTheDocument();
    expect(screen.getByText('docs/guide.md:14')).toBeInTheDocument();
    expect(screen.getByText(/Grade B \(2 ms\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Tech Debt/i }));
    expect(screen.getByText(/stream huge files incrementally/i)).toBeInTheDocument();
    expect(screen.getByText(/tighten retry backoff/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Filter findings/i), {
      target: { value: 'retry' },
    });
    expect(screen.queryByText(/stream huge files incrementally/i)).not.toBeInTheDocument();
    expect(screen.getByText(/tighten retry backoff/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Filter findings/i), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('tab', { name: /Files/i }));
    expect(screen.getByText('engine/scanner.blood')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Readiness/i }));
    expect(screen.getByText('Handover Readiness Checklist')).toBeInTheDocument();
    expect(screen.getByText('Prioritized Remediation Plan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy PR Summary/i })).toBeInTheDocument();
  });

  it('surfaces API validation errors clearly without crashing', async () => {
    installFetchMock(async () =>
      new Response(JSON.stringify({ error: 'Path is outside the allowed workspace root.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Path is outside the allowed workspace root.',
      );
    });
  });

  it('triggers a scan when clicking a workspace preset', async () => {
    const fetchMock = installFetchMock();
    render(<App />);

    await screen.findByText('./missing-arch.md');
    fireEvent.click(screen.getByRole('button', { name: 'engine' }));

    await waitFor(() => {
      const scanCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/scan'));
      expect(scanCalls.length).toBeGreaterThanOrEqual(2);
      const lastBody = JSON.parse(String(scanCalls[scanCalls.length - 1][1]?.body));
      expect(lastBody.targetPath).toBe('/workspace/blood-prototype/engine');
    });
  });

  it('switches to Public GitHub URL mode and opens Export Audit modal', async () => {
    const fetchMock = installFetchMock();
    render(<App />);

    await screen.findByText('./missing-arch.md');
    fireEvent.click(screen.getByRole('button', { name: /Public GitHub URL/i }));
    fireEvent.change(screen.getByLabelText(/Public GitHub repository URL/i), {
      target: { value: 'https://github.com/vercel/next.js' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Audit GitHub Repo/i }));

    await waitFor(() => {
      const ghCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/scan-github'));
      expect(ghCalls.length).toBe(1);
      expect(JSON.parse(String(ghCalls[0][1]?.body))).toEqual({
        repoUrl: 'https://github.com/vercel/next.js',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Export Audit Report/i }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog.tagName).toBe('DIALOG');
    expect(screen.getByText(/Agency Audit Pass/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Continue with Free/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes ExportModal cleanly on cancel event and header Close button', async () => {
    installFetchMock();
    render(<App />);
    await screen.findByText('./missing-arch.md');

    fireEvent.click(screen.getByRole('button', { name: /Export Audit Report/i }));
    const dialog = screen.getByRole('dialog') as HTMLDialogElement;
    expect(dialog).toBeInTheDocument();

    const cancelEvent = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Export Audit Report/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close export dialog/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('paginates large result sets and supports ArrowRight tab navigation', async () => {
    const manyDebt = Array.from({ length: 125 }, (_, i) => ({
      file: `src/file-${i + 1}.ts`,
      line: i + 1,
      kind: 'TODO',
      text: `// TODO: item ${i + 1}`,
    }));
    installFetchMock(async () =>
      new Response(JSON.stringify({ ...mockReport, debt_items: manyDebt }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<App />);
    await screen.findByText('./missing-arch.md');

    const linksTab = screen.getByRole('tab', { name: /Broken Links/i });
    linksTab.focus();
    fireEvent.keyDown(linksTab, { key: 'ArrowRight' });

    expect(screen.getByRole('tab', { name: /Tech Debt/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Showing 1–100 of 125/i)).toBeInTheDocument();
    expect(screen.getByText('src/file-1.ts:1')).toBeInTheDocument();
    expect(screen.queryByText('src/file-101.ts:101')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    expect(screen.getByText(/Showing 101–125 of 125/i)).toBeInTheDocument();
    expect(screen.getByText('src/file-101.ts:101')).toBeInTheDocument();
  });

  it('shows Clear filter button when typing and live scanning banner on rescan', async () => {
    const deferred: { resolve: ((res: Response) => void) | null } = { resolve: null };
    let callCount = 0;
    installFetchMock(() => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve(
          new Response(JSON.stringify(mockReport), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return new Promise<Response>((resolve) => {
        deferred.resolve = resolve;
      });
    });

    render(<App />);
    await screen.findByText('./missing-arch.md');

    expect(screen.queryByRole('button', { name: /Clear filter/i })).not.toBeInTheDocument();
    const input = screen.getByPlaceholderText(/Filter findings/i);
    fireEvent.change(input, { target: { value: 'missing' } });
    const clearBtn = screen.getByRole('button', { name: /Clear filter/i });
    expect(clearBtn).toBeInTheDocument();

    fireEvent.click(clearBtn);
    expect(input).toHaveValue('');
    expect(screen.queryByRole('button', { name: /Clear filter/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'engine' }));
    expect(await screen.findByText(/Scanning repository files/i)).toBeInTheDocument();

    deferred.resolve?.(
      new Response(JSON.stringify(mockReport), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText(/Scanning repository files/i)).not.toBeInTheDocument();
    });
  });

  it('defaults to public GitHub mode when localScanEnabled is false and unlocks Agency Pass via license key', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/config')) {
        return new Response(
          JSON.stringify({
            localScanEnabled: false,
            defaultMode: 'github',
            defaultRoot: '',
            allowRoot: '',
            stripeCheckoutEnabled: true,
            presets: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/scan-github')) {
        return new Response(JSON.stringify(mockReport), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/license/verify')) {
        return new Response(JSON.stringify({ valid: true, tier: 'agency' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    render(<App />);
    expect(await screen.findByText('./missing-arch.md')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Local Folder/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Audit GitHub Repo/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Privacy Policy & Terms/i }));
    expect(screen.getByText(/Zero-Retention Privacy Policy/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Export Audit Report/i }));
    expect(screen.getByRole('button', { name: /Get Agency Pass/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Agency Pass license key/i), {
      target: { value: 'BSPRO.demo.sig' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Unlock$/i }));

    expect(await screen.findByText(/Agency Audit Pass Active/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download White-Label HTML/i })).toBeInTheDocument();
  });

  it('preserves pending Stripe paymentNotice across initial scan and displays partial banner when truncated', async () => {
    window.history.replaceState({}, '', '/?checkout=success&session_id=cs_test_pending_12345');
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/checkout/session')) {
          return new Response(JSON.stringify({ unlocked: false, paymentStatus: 'unpaid' }), {
            status: 202,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/config')) {
          return new Response(
            JSON.stringify({
              localScanEnabled: false,
              defaultMode: 'github',
              defaultRoot: '',
              allowRoot: '',
              presets: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/scan-github')) {
          return new Response(
            JSON.stringify({
              ...mockReport,
              truncated: true,
              broken_total: 2500,
              debt_total: 3100,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      });

      render(<App />);
      expect(await screen.findByText(/2,500 broken links/i)).toBeInTheDocument();
      expect(screen.getByText(/Payment is still confirming with Stripe/i)).toBeInTheDocument();
      expect(window.location.search).toContain('session_id=cs_test_pending_12345');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});
