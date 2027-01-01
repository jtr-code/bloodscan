import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import type Stripe from 'stripe';
import {
  classifyGithubScanError,
  ConcurrencyGate,
  FixedWindowRateLimiter,
  parsePublicGithubUrl,
  ReportCache,
  scanPublicGithubRepo,
} from './githubScan';
import { validateScanPath } from './scanGuard';
import {
  createAgencyCheckoutSession,
  createFulfilledSessionStore,
  createStripeClient,
  processStripeWebhook,
  retrieveAndValidateAgencySession,
  signAgencyLicense,
  verifyAgencyLicense,
} from './stripeLicense';

const execFileAsync = promisify(execFile);
const MAX_BODY_BYTES = 16 * 1024;
const MAX_WEBHOOK_BYTES = 128 * 1024;
const SCAN_TIMEOUT_MS = 15_000;
const SCAN_MAX_BUFFER = 5 * 1024 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MAX_CONCURRENT_CLONES = 2;

function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown>,
): void {
  const payload = JSON.stringify({
    level,
    event,
    entryPoint: 'api',
    ts: new Date().toISOString(),
    ...fields,
  });
  if (level === 'error') {
    console.error(payload);
  } else if (level === 'warn') {
    console.warn(payload);
  } else {
    console.info(payload);
  }
}

export function applySecurityHeaders(
  res: ServerResponse,
  opts: { isHttps?: boolean; isHtml?: boolean } = {},
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (opts.isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (opts.isHtml) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.stripe.com; frame-src https://checkout.stripe.com https://*.stripe.com; object-src 'none'; base-uri 'self'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'",
    );
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, requestId?: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  applySecurityHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (requestId) {
    res.setHeader('X-Request-Id', requestId);
  }
  res.end(JSON.stringify(body));
}

function isAllowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  if (!host) return false;
  return origin === `http://${host}` || origin === `https://${host}`;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers['content-type'];
  if (!ct) return false;
  const mime = ct.split(';')[0].trim().toLowerCase();
  return mime === 'application/json';
}

function getClientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    // Only trust a host-specific header when explicitly configured (prevents spoofing).
    const name = process.env.BLOODSCAN_CLIENT_IP_HEADER?.trim().toLowerCase();
    const val = name ? req.headers[name] : undefined;
    if (typeof val === 'string' && val.trim()) return val.trim();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string') {
      const hops = xff.split(',').map((s) => s.trim()).filter(Boolean);
      // Rightmost hop is appended by the immediate trusted proxy and cannot be spoofed by clients.
      const last = hops[hops.length - 1];
      if (last) return last;
    }
  }
  return req.socket?.remoteAddress ?? 'local';
}

function resolveCheckoutOrigin(
  req: IncomingMessage,
  trustProxy: boolean,
  publicUrl?: string,
): string | null {
  if (publicUrl) {
    try {
      const u = new URL(publicUrl);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return u.origin;
      }
    } catch {
      return null;
    }
  }
  const host = req.headers.host;
  if (!host || /[\s/\\@]/.test(host)) return null;
  let proto = 'http';
  if (trustProxy && req.headers['x-forwarded-proto'] === 'https') {
    proto = 'https';
  } else if (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://')) {
    proto = 'https';
  }
  return `${proto}://${host}`;
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request payload too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => {
      reject(Object.assign(new Error('Failed to read request body.'), { status: 400 }));
    });
  });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, MAX_BODY_BYTES);
  const text = raw.toString('utf8');
  let parsed: unknown;
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON payload.'), { status: 400 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Expected a JSON object.'), { status: 400 });
  }
  return parsed as Record<string, unknown>;
}

export interface ApiHandlerOptions {
  repoRoot: string;
  allowRoot: string;
  bloodBin: string;
  enableLocalScan?: boolean;
  trustProxy?: boolean;
  publicUrl?: string;
  checkoutUrl?: string;
  stripeSecretKey?: string;
  stripePriceId?: string;
  stripeWebhookSecret?: string;
  licenseSecret?: string;
  stripeClient?: Stripe;
  resendApiKey?: string;
  licenseEmailFrom?: string;
  supportEmail?: string;
  sendEmail?: (msg: { to: string; subject: string; text: string }) => Promise<void>;
}

export function createApiHandlers(opts: ApiHandlerOptions) {
  const enableLocalScan = opts.enableLocalScan ?? true;
  const trustProxy = opts.trustProxy ?? false;
  const apiLimiter = new FixedWindowRateLimiter(120, 60 * 1000);
  const cloneLimiter = new FixedWindowRateLimiter(10, 5 * 60 * 1000);
  const globalCloneLimiter = new FixedWindowRateLimiter(60, 5 * 60 * 1000);
  const billingLimiter = new FixedWindowRateLimiter(20, 5 * 60 * 1000);
  const githubCache = new ReportCache<Record<string, unknown>>(50, CACHE_TTL_MS, CACHE_MAX_BYTES);
  const inflightGithubScans = new Map<string, Promise<Record<string, unknown>>>();
  const cloneGate = new ConcurrencyGate(MAX_CONCURRENT_CLONES);
  const paidSessions = createFulfilledSessionStore();
  const stripe = opts.stripeClient ?? (opts.stripeSecretKey ? createStripeClient(opts.stripeSecretKey) : null);
  let cachedEngineHealth: { mtimeMs: number; checkedAt: number; ok: boolean } | null = null;

  async function isEngineExecutable(): Promise<boolean> {
    let st: fs.Stats;
    try {
      st = fs.statSync(opts.bloodBin);
    } catch {
      return false;
    }
    const now = Date.now();
    if (
      cachedEngineHealth &&
      cachedEngineHealth.mtimeMs === st.mtimeMs &&
      now - cachedEngineHealth.checkedAt < 30_000
    ) {
      return cachedEngineHealth.ok;
    }

    // Execute a real JSON probe against an empty dir so wrong-arch / broken binaries fail cleanly.
    let ok = false;
    const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodscan-probe-'));
    try {
      const { stdout } = await execFileAsync(opts.bloodBin, [probeDir, '--json'], { timeout: 5_000 });
      ok = typeof (JSON.parse(stdout) as { total_files?: unknown }).total_files === 'number';
    } catch {
      ok = false;
    } finally {
      fs.rmSync(probeDir, { recursive: true, force: true });
    }
    cachedEngineHealth = { mtimeMs: st.mtimeMs, checkedAt: now, ok };
    return ok;
  }

  function enforceRateLimit(
    limiter: FixedWindowRateLimiter,
    req: IncomingMessage,
    res: ServerResponse,
    requestId: string,
  ): boolean {
    const rate = limiter.check(getClientIp(req, trustProxy));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      sendJson(res, 429, { error: `Rate limit exceeded. Try again in ${rate.retryAfterSec}s.` }, requestId);
      return false;
    }
    return true;
  }

  async function handleHealth(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, requestId);
      return;
    }
    const engineReady = await isEngineExecutable();
    sendJson(
      res,
      engineReady ? 200 : 503,
      {
        ok: engineReady,
        engine: engineReady,
        mode: enableLocalScan ? 'local+github' : 'public-github',
      },
      requestId,
    );
  }

  function handleConfig(req: IncomingMessage, res: ServerResponse): void {
    const requestId = crypto.randomUUID();
    if (!isAllowedOrigin(req)) {
      sendJson(res, 403, { error: 'Cross-origin request rejected.' }, requestId);
      return;
    }
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, requestId);
      return;
    }
    sendJson(
      res,
      200,
      {
        localScanEnabled: enableLocalScan,
        defaultMode: enableLocalScan ? 'local' : 'github',
        defaultRoot: enableLocalScan ? opts.repoRoot : '',
        allowRoot: enableLocalScan ? opts.allowRoot : '',
        checkoutUrl: opts.checkoutUrl ?? '',
        stripeCheckoutEnabled: Boolean(stripe && opts.stripePriceId),
        supportEmail: opts.supportEmail ?? '',
        presets: enableLocalScan
          ? [
              { label: 'blood-prototype', path: opts.repoRoot },
              { label: 'engine', path: path.join(opts.repoRoot, 'engine') },
              { label: 'web', path: path.join(opts.repoRoot, 'web') },
              { label: 'docs', path: path.join(opts.repoRoot, 'docs') },
            ]
          : [],
      },
      requestId,
    );
  }

  async function preflightPost(
    req: IncomingMessage,
    res: ServerResponse,
    requestId: string,
  ): Promise<Record<string, unknown> | null> {
    if (!isAllowedOrigin(req)) {
      sendJson(res, 403, { error: 'Cross-origin request rejected.' }, requestId);
      return null;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, requestId);
      return null;
    }
    if (!isJsonContentType(req)) {
      sendJson(res, 415, { error: 'Content-Type must be application/json.' }, requestId);
      return null;
    }
    try {
      return await readJsonBody(req);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 400;
      const message = err instanceof Error ? err.message : 'Invalid request.';
      sendJson(res, status, { error: message }, requestId);
      return null;
    }
  }

  async function handleScan(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    const started = Date.now();
    if (!enableLocalScan) {
      sendJson(
        res,
        403,
        { error: 'Local filesystem scanning is disabled in public hosting mode.' },
        requestId,
      );
      return;
    }

    const body = await preflightPost(req, res, requestId);
    if (!body) return;

    if (!fs.existsSync(opts.bloodBin)) {
      sendJson(
        res,
        503,
        {
          error: 'Blood scanner binary not found. Run `blood build --release -o bloodscan` inside engine/.',
        },
        requestId,
      );
      return;
    }

    const guard = validateScanPath(body.targetPath, opts.allowRoot);
    if (!guard.ok) {
      sendJson(res, guard.status, { error: guard.error }, requestId);
      return;
    }

    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);

    try {
      const { stdout } = await execFileAsync(opts.bloodBin, [guard.resolved, '--json'], {
        timeout: SCAN_TIMEOUT_MS,
        maxBuffer: SCAN_MAX_BUFFER,
        signal: ac.signal,
      });
      const report: unknown = JSON.parse(stdout);
      if (!res.writableEnded) {
        logEvent('info', 'local_scan_complete', { requestId, durationMs: Date.now() - started });
        sendJson(res, 200, report, requestId);
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError' || ac.signal.aborted) {
        return;
      }
      logEvent('error', 'local_scan_failed', { requestId, durationMs: Date.now() - started });
      if (!res.writableEnded) {
        sendJson(res, 500, { error: 'Blood scanner failed to analyze the target directory.' }, requestId);
      }
    } finally {
      res.off('close', onClose);
    }
  }

  async function handleGithubScan(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    const started = Date.now();
    const body = await preflightPost(req, res, requestId);
    if (!body) return;

    if (!enforceRateLimit(apiLimiter, req, res, requestId)) return;

    if (!fs.existsSync(opts.bloodBin)) {
      sendJson(
        res,
        503,
        {
          error: 'Blood scanner binary not found. Run `blood build --release -o bloodscan` inside engine/.',
        },
        requestId,
      );
      return;
    }

    const parsed = parsePublicGithubUrl(body.repoUrl);
    if (!parsed.ok) {
      sendJson(res, 400, { error: parsed.error }, requestId);
      return;
    }

    const cached = githubCache.get(parsed.slug);
    if (cached) {
      logEvent('info', 'github_scan_cache_hit', {
        requestId,
        slug: parsed.slug,
        durationMs: Date.now() - started,
      });
      sendJson(res, 200, cached, requestId);
      return;
    }

    let pendingScan = inflightGithubScans.get(parsed.slug);
    if (!pendingScan) {
      // Check per-IP limit first so blocked clients cannot exhaust the shared global quota.
      if (!enforceRateLimit(cloneLimiter, req, res, requestId)) return;
      const globalCheck = globalCloneLimiter.check('global');
      if (!globalCheck.allowed) {
        res.setHeader('Retry-After', String(globalCheck.retryAfterSec));
        sendJson(
          res,
          429,
          { error: `Scanner capacity limit reached. Try again in ${globalCheck.retryAfterSec}s.` },
          requestId,
        );
        return;
      }

      const releaseGate = cloneGate.tryAcquire();
      if (!releaseGate) {
        res.setHeader('Retry-After', '5');
        sendJson(
          res,
          503,
          { error: 'Scanner is busy with other repositories. Please retry in a few seconds.' },
          requestId,
        );
        return;
      }

      pendingScan = scanPublicGithubRepo({
        cloneUrl: parsed.cloneUrl,
        slug: parsed.slug,
        bloodBin: opts.bloodBin,
      })
        .then((report) => {
          githubCache.set(parsed.slug, report);
          return report;
        })
        .finally(() => {
          inflightGithubScans.delete(parsed.slug);
          releaseGate();
        });

      inflightGithubScans.set(parsed.slug, pendingScan);
    }

    try {
      const report = await pendingScan;
      if (!res.writableEnded) {
        logEvent('info', 'github_scan_complete', {
          requestId,
          slug: parsed.slug,
          durationMs: Date.now() - started,
        });
        sendJson(res, 200, report, requestId);
      }
    } catch (err) {
      const classified = classifyGithubScanError(err);
      logEvent('warn', 'github_scan_failed', {
        requestId,
        slug: parsed.slug,
        status: classified.status,
        durationMs: Date.now() - started,
      });
      if (!res.writableEnded) {
        sendJson(res, classified.status, { error: classified.message }, requestId);
      }
    }
  }

  async function handleCheckout(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    const body = await preflightPost(req, res, requestId);
    if (!body) return;
    if (!enforceRateLimit(billingLimiter, req, res, requestId)) return;

    if (!stripe || !opts.stripePriceId) {
      sendJson(res, 501, { error: 'Stripe Checkout is not configured on this server.' }, requestId);
      return;
    }

    const originUrl = resolveCheckoutOrigin(req, trustProxy, opts.publicUrl);
    if (!originUrl) {
      sendJson(res, 400, { error: 'Missing valid PUBLIC_URL or Host configuration.' }, requestId);
      return;
    }

    try {
      const session = await createAgencyCheckoutSession({
        stripe,
        priceId: opts.stripePriceId,
        originUrl,
      });
      logEvent('info', 'checkout_session_created', { requestId, sessionId: session.id });
      sendJson(res, 200, { url: session.url, sessionId: session.id }, requestId);
    } catch (err) {
      const e = err as { type?: string; code?: string; param?: string; message?: string };
      logEvent('error', 'checkout_session_failed', {
        requestId,
        stripeType: e?.type,
        stripeCode: e?.code,
        stripeParam: e?.param,
        stripeMessage: e?.message,
      });
      sendJson(res, 502, { error: 'Unable to initialize Stripe Checkout.' }, requestId);
    }
  }

  async function handleCheckoutSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    if (!isAllowedOrigin(req)) {
      sendJson(res, 403, { error: 'Cross-origin request rejected.' }, requestId);
      return;
    }
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed.' }, requestId);
      return;
    }
    if (!enforceRateLimit(billingLimiter, req, res, requestId)) return;

    if (!stripe || !opts.licenseSecret) {
      sendJson(res, 501, { error: 'Stripe fulfillment is not configured.' }, requestId);
      return;
    }

    const rawUrl = req.url ?? '';
    const qsIdx = rawUrl.indexOf('?');
    const params = new URLSearchParams(qsIdx >= 0 ? rawUrl.slice(qsIdx + 1) : '');
    const sessionId = params.get('session_id')?.trim() ?? '';
    if (!/^cs_[a-zA-Z0-9_]{8,120}$/.test(sessionId)) {
      sendJson(res, 400, { error: 'Invalid Stripe Checkout session ID.' }, requestId);
      return;
    }

    try {
      if (!paidSessions.hasPaid(sessionId)) {
        const result = await retrieveAndValidateAgencySession(stripe, sessionId, opts.stripePriceId);
        if (result.status === 'pending') {
          sendJson(res, 202, { unlocked: false, paymentStatus: result.session.payment_status }, requestId);
          return;
        }
        if (result.status === 'invalid') {
          sendJson(res, 403, { unlocked: false, error: 'Checkout session is not a valid Agency Pass purchase.' }, requestId);
          return;
        }
        paidSessions.markPaid(result.session.id);
      }
      const license = signAgencyLicense(sessionId, opts.licenseSecret);
      sendJson(res, 200, { unlocked: true, license }, requestId);
    } catch (err) {
      const e = err as { type?: string; code?: string; param?: string; message?: string };
      logEvent('error', 'checkout_session_verify_failed', {
        requestId,
        stripeType: e?.type,
        stripeCode: e?.code,
        stripeParam: e?.param,
        stripeMessage: e?.message,
      });
      sendJson(res, 502, { error: 'Unable to verify Stripe Checkout session.' }, requestId);
    }
  }

  async function handleStripeWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' }, requestId);
      return;
    }
    if (!stripe || !opts.stripeWebhookSecret || !opts.licenseSecret) {
      sendJson(res, 501, { error: 'Stripe webhook endpoint is not configured.' }, requestId);
      return;
    }
    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string' || !sig) {
      sendJson(res, 400, { error: 'Missing Stripe-Signature header.' }, requestId);
      return;
    }

    try {
      const rawBody = await readRawBody(req, MAX_WEBHOOK_BYTES);
      const result = await processStripeWebhook({
        stripe,
        rawBody,
        signature: sig,
        webhookSecret: opts.stripeWebhookSecret,
        licenseSecret: opts.licenseSecret,
        expectedPriceId: opts.stripePriceId,
        store: paidSessions,
      });
      logEvent('info', 'stripe_webhook_processed', {
        requestId,
        action: result.action,
        sessionId: result.sessionId,
      });

      if (result.action === 'fulfilled' && result.customerEmail) {
        const subject = 'Your BloodScan Agency Audit Pass License Key';
        const text = [
          'Thank you for purchasing the BloodScan Agency Audit Pass ($49 one-time).',
          '',
          `License Key: ${result.license}`,
          '',
          'Paste this BSPRO key in Export Audit Report -> Unlock to activate white-label PDF/HTML exports in any browser.',
          ...(opts.supportEmail ? ['', `Support & 14-day refunds: ${opts.supportEmail}`] : []),
        ].join('\n');

        try {
          if (opts.sendEmail) {
            await opts.sendEmail({ to: result.customerEmail, subject, text });
            logEvent('info', 'license_email_sent', { requestId, sessionId: result.sessionId });
          } else if (opts.resendApiKey && opts.licenseEmailFrom) {
            const emailRes = await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${opts.resendApiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                from: opts.licenseEmailFrom,
                to: [result.customerEmail],
                subject,
                text,
              }),
              signal: AbortSignal.timeout(8_000),
            });
            if (!emailRes.ok) {
              throw new Error(`Resend HTTP ${emailRes.status}`);
            }
            logEvent('info', 'license_email_sent', { requestId, sessionId: result.sessionId });
          } else {
            logEvent('info', 'license_email_skipped', {
              requestId,
              sessionId: result.sessionId,
              reason: 'not_configured',
            });
          }
        } catch {
          logEvent('warn', 'license_email_failed', { requestId, sessionId: result.sessionId });
        }
      }

      sendJson(res, 200, { received: true, action: result.action }, requestId);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 400;
      logEvent('warn', 'stripe_webhook_rejected', { requestId });
      sendJson(res, status, { error: 'Webhook verification failed.' }, requestId);
    }
  }

  async function handleVerifyLicense(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = crypto.randomUUID();
    const body = await preflightPost(req, res, requestId);
    if (!body) return;
    if (!enforceRateLimit(billingLimiter, req, res, requestId)) return;

    if (!opts.licenseSecret) {
      sendJson(res, 501, { valid: false, error: 'License verification is not configured.' }, requestId);
      return;
    }

    const verified = verifyAgencyLicense(body.license, opts.licenseSecret);
    if (!verified.valid) {
      sendJson(res, 401, { valid: false, error: 'Invalid Agency Pass license key.' }, requestId);
      return;
    }

    sendJson(res, 200, { valid: true, tier: verified.payload.tier }, requestId);
  }

  return {
    handleHealth,
    handleConfig,
    handleScan,
    handleGithubScan,
    handleCheckout,
    handleCheckoutSession,
    handleStripeWebhook,
    handleVerifyLicense,
  };
}

export function buildEnvApiOptions(defaults: { repoRoot: string; enableLocalDefault: boolean }): ApiHandlerOptions {
  const bloodBin = process.env.BLOODSCAN_BIN
    ? path.resolve(process.env.BLOODSCAN_BIN)
    : path.join(defaults.repoRoot, 'engine', 'bloodscan');
  const defaultAllowRoot = path.join(os.homedir(), 'Desktop', 'codeSpace');
  const allowRoot = process.env.BLOODSCAN_ALLOW_ROOT
    ? path.resolve(process.env.BLOODSCAN_ALLOW_ROOT)
    : fs.existsSync(defaultAllowRoot)
      ? defaultAllowRoot
      : defaults.repoRoot;
  const enableLocalScan =
    process.env.BLOODSCAN_ENABLE_LOCAL !== undefined
      ? process.env.BLOODSCAN_ENABLE_LOCAL === '1'
      : defaults.enableLocalDefault;

  return {
    repoRoot: defaults.repoRoot,
    allowRoot,
    bloodBin,
    enableLocalScan,
    trustProxy: process.env.BLOODSCAN_TRUST_PROXY === '1',
    publicUrl: process.env.PUBLIC_URL ?? '',
    checkoutUrl: process.env.BLOODSCAN_CHECKOUT_URL ?? '',
    stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
    stripePriceId: process.env.STRIPE_PRICE_ID ?? '',
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
    licenseSecret: process.env.BLOODSCAN_LICENSE_SECRET ?? '',
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    licenseEmailFrom: process.env.BLOODSCAN_EMAIL_FROM ?? '',
    supportEmail: process.env.BLOODSCAN_SUPPORT_EMAIL ?? '',
  };
}

export function bloodScanPlugin(): Plugin {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const handlers = createApiHandlers(
    buildEnvApiOptions({ repoRoot, enableLocalDefault: true }),
  );

  const register = (
    middlewares: { use: (route: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => void },
  ) => {
    middlewares.use('/api/health', (req, res) => {
      void handlers.handleHealth(req, res);
    });
    middlewares.use('/api/config', handlers.handleConfig);
    middlewares.use('/api/scan-github', (req, res) => {
      void handlers.handleGithubScan(req, res);
    });
    middlewares.use('/api/scan', (req, res) => {
      void handlers.handleScan(req, res);
    });
    middlewares.use('/api/checkout/session', (req, res) => {
      void handlers.handleCheckoutSession(req, res);
    });
    middlewares.use('/api/checkout', (req, res) => {
      void handlers.handleCheckout(req, res);
    });
    middlewares.use('/api/stripe/webhook', (req, res) => {
      void handlers.handleStripeWebhook(req, res);
    });
    middlewares.use('/api/license/verify', (req, res) => {
      void handlers.handleVerifyLicense(req, res);
    });
  };

  return {
    name: 'bloodscan-api',
    configureServer(server) {
      register(server.middlewares);
    },
    configurePreviewServer(server) {
      register(server.middlewares);
    },
  };
}
