// @vitest-environment node
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiHandlers } from './bloodPlugin';
import { AGENCY_PRODUCT_TAG, signAgencyLicense } from './stripeLicense';

function makeMockReq(opts: {
  method: string;
  headers?: Record<string, string>;
  body?: string;
}): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage;
  req.method = opts.method;
  req.headers = opts.headers ?? {};
  req.destroy = () => req;
  queueMicrotask(() => {
    if (opts.body !== undefined) {
      req.emit('data', Buffer.from(opts.body, 'utf8'));
    }
    req.emit('end');
  });
  return req;
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  let rawBody = '';
  const res = new EventEmitter() as ServerResponse & {
    statusCode: number;
    writableEnded: boolean;
    json: () => unknown;
    headers: Record<string, string>;
  };
  res.statusCode = 200;
  res.writableEnded = false;
  res.setHeader = (k: string, v: string | number | readonly string[]) => {
    headers[k.toLowerCase()] = String(v);
    return res;
  };
  (res as ServerResponse).end = ((chunk?: string | Buffer) => {
    if (chunk) rawBody += chunk.toString();
    res.writableEnded = true;
    res.emit('finish');
    return res;
  }) as unknown as ServerResponse['end'];
  res.json = () => JSON.parse(rawBody);
  res.headers = headers;
  return res;
}

describe('bloodPlugin API handlers', () => {
  let tmpRoot: string;
  let repoDir: string;
  let fakeBin: string;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodscan-plugin-'));
    repoDir = path.join(tmpRoot, 'repo');
    fs.mkdirSync(repoDir, { recursive: true });
    fakeBin = path.join(tmpRoot, 'fake-bloodscan.sh');
    fs.writeFileSync(
      fakeBin,
      '#!/bin/sh\nif [ "$1" = "fail" ]; then exit 1; fi\necho \'{"root":"\'$1\'","duration_ms":1,"total_files":0,"total_lines":0,"total_bytes":0,"skipped_files":0,"broken_links":[],"debt_items":[],"extensions":[],"largest_files":[]}\'\n',
    );
    fs.chmodSync(fakeBin, 0o755);
  });

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('rejects cross-origin requests on /api/config and /api/scan with 403', async () => {
    const { handleConfig, handleScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
    });

    const res1 = makeMockRes();
    handleConfig(
      makeMockReq({ method: 'GET', headers: { host: '127.0.0.1:5173', origin: 'https://evil.example' } }),
      res1,
    );
    expect(res1.statusCode).toBe(403);

    const res2 = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: {
          host: '127.0.0.1:5173',
          origin: 'http://other.localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ targetPath: repoDir }),
      }),
      res2,
    );
    expect(res2.statusCode).toBe(403);
  });

  it('requires application/json content-type on POST /api/scan (415)', async () => {
    const { handleScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
    });

    const res = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: { host: '127.0.0.1:5173', 'content-type': 'text/plain' },
        body: JSON.stringify({ targetPath: repoDir }),
      }),
      res,
    );
    expect(res.statusCode).toBe(415);
  });

  it('enforces 405, 413 oversized body, 400 invalid json, and 503 missing binary', async () => {
    const { handleScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
    });

    const r405 = makeMockRes();
    await handleScan(makeMockReq({ method: 'GET' }), r405);
    expect(r405.statusCode).toBe(405);

    const r413 = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(17 * 1024),
      }),
      r413,
    );
    expect(r413.statusCode).toBe(413);

    const r400 = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '["array"]',
      }),
      r400,
    );
    expect(r400.statusCode).toBe(400);

    const { handleScan: missingBinScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: path.join(tmpRoot, 'does-not-exist'),
    });
    const r503 = makeMockRes();
    await missingBinScan(
      makeMockReq({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetPath: repoDir }),
      }),
      r503,
    );
    expect(r503.statusCode).toBe(503);
  });

  it('executes binary with security headers on valid same-origin request', async () => {
    const { handleScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
    });

    const res = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: {
          host: '127.0.0.1:5173',
          origin: 'http://127.0.0.1:5173',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ targetPath: repoDir }),
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect((res.json() as { total_files: number }).total_files).toBe(0);
  });

  it('disables local scan and hides filesystem paths in public hosting mode', async () => {
    const { handleConfig, handleHealth, handleScan } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
      enableLocalScan: false,
    });

    const cfgRes = makeMockRes();
    handleConfig(makeMockReq({ method: 'GET', headers: { host: 'bloodscan.example' } }), cfgRes);
    expect(cfgRes.statusCode).toBe(200);
    expect(cfgRes.json()).toMatchObject({
      localScanEnabled: false,
      defaultMode: 'github',
      defaultRoot: '',
      allowRoot: '',
      presets: [],
    });

    const scanRes = makeMockRes();
    await handleScan(
      makeMockReq({
        method: 'POST',
        headers: { host: 'bloodscan.example', 'content-type': 'application/json' },
        body: JSON.stringify({ targetPath: repoDir }),
      }),
      scanRes,
    );
    expect(scanRes.statusCode).toBe(403);

    const healthRes = makeMockRes();
    await handleHealth(makeMockReq({ method: 'GET' }), healthRes);
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json()).toMatchObject({ ok: true, engine: true, mode: 'public-github' });

    const brokenBin = path.join(tmpRoot, 'bad-arch-bin');
    fs.writeFileSync(brokenBin, '\x00\x01\x02invalid-elf-binary');
    fs.chmodSync(brokenBin, 0o755);
    const { handleHealth: badHealth } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: brokenBin,
    });
    const badRes = makeMockRes();
    await badHealth(makeMockReq({ method: 'GET' }), badRes);
    expect(badRes.statusCode).toBe(503);
    expect(badRes.json()).toMatchObject({ ok: false, engine: false });
  });

  it('verifies signed Agency Pass license tokens and rejects invalid tokens', async () => {
    const secret = 'test_license_secret_123';
    const validToken = signAgencyLicense('cs_test_ok', secret, 1_700_000_000);
    const { handleVerifyLicense } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
      licenseSecret: secret,
    });

    const okRes = makeMockRes();
    await handleVerifyLicense(
      makeMockReq({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ license: validToken }),
      }),
      okRes,
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ valid: true, tier: 'agency' });

    const badRes = makeMockRes();
    await handleVerifyLicense(
      makeMockReq({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ license: `${validToken}x` }),
      }),
      badRes,
    );
    expect(badRes.statusCode).toBe(401);
  });

  it('emails the signed BSPRO license key automatically on paid Stripe webhook', async () => {
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const fakeStripe = {
      webhooks: {
        constructEvent: vi.fn().mockReturnValue({
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_live_webhook_123456',
              mode: 'payment',
              payment_status: 'paid',
              metadata: { product: AGENCY_PRODUCT_TAG },
            },
          },
        }),
      },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_live_webhook_123456',
            mode: 'payment',
            payment_status: 'paid',
            metadata: { product: AGENCY_PRODUCT_TAG },
            customer_details: { email: 'buyer@agency.example' },
            line_items: { data: [{ price: { id: 'price_agency_49' }, quantity: 1 }] },
          }),
        },
      },
    } as unknown as Stripe;

    const { handleStripeWebhook } = createApiHandlers({
      repoRoot: repoDir,
      allowRoot: tmpRoot,
      bloodBin: fakeBin,
      stripeClient: fakeStripe,
      stripePriceId: 'price_agency_49',
      stripeWebhookSecret: 'whsec_test',
      licenseSecret: 'test_license_secret_123',
      supportEmail: 'support@bloodscan.example',
      sendEmail: async (msg) => {
        sent.push(msg);
      },
    });

    const res = makeMockRes();
    await handleStripeWebhook(
      makeMockReq({
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=sig' },
        body: '{}',
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, action: 'fulfilled' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('buyer@agency.example');
    expect(sent[0]?.text).toContain('BSPRO.');
    expect(sent[0]?.text).toContain('support@bloodscan.example');
  });
});
