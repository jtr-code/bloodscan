import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import {
  classifyGithubScanError,
  FixedWindowRateLimiter,
  parsePublicGithubUrl,
  scanPublicGithubRepo,
} from './githubScan';
import { validateScanPath } from './scanGuard';

const execFileAsync = promisify(execFile);
const MAX_BODY_BYTES = 16 * 1024;
const SCAN_TIMEOUT_MS = 15_000;
const SCAN_MAX_BUFFER = 5 * 1024 * 1024;

function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown>,
): void {
  const payload = JSON.stringify({
    level,
    event,
    entryPoint: 'vite_api',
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

function sendJson(res: ServerResponse, status: number, body: unknown, requestId?: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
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
  const ct = req.headers['content-type'] ?? '';
  return ct.toLowerCase().split(';')[0].trim() === 'application/json';
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed: unknown = text.trim() ? JSON.parse(text) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Expected a JSON object.'), { status: 400 }));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { status: 400 }));
      }
    });
    req.on('error', () => {
      reject(Object.assign(new Error('Failed to read request body.'), { status: 400 }));
    });
  });
}

export interface ApiHandlerOptions {
  repoRoot: string;
  allowRoot: string;
  bloodBin: string;
  checkoutUrl?: string;
}

export function createApiHandlers(opts: ApiHandlerOptions) {
  const githubLimiter = new FixedWindowRateLimiter(10, 5 * 60 * 1000);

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
        defaultRoot: opts.repoRoot,
        allowRoot: opts.allowRoot,
        checkoutUrl: opts.checkoutUrl ?? '',
        presets: [
          { label: 'blood-prototype', path: opts.repoRoot },
          { label: 'engine', path: path.join(opts.repoRoot, 'engine') },
          { label: 'web', path: path.join(opts.repoRoot, 'web') },
          { label: 'docs', path: path.join(opts.repoRoot, 'docs') },
        ],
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
    if (!fs.existsSync(opts.bloodBin)) {
      sendJson(
        res,
        503,
        {
          error: 'Blood scanner binary not found. Run `blood build --release -o bloodscan` inside engine/.',
        },
        requestId,
      );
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
    const body = await preflightPost(req, res, requestId);
    if (!body) return;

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

    const ip = req.socket?.remoteAddress ?? 'local';
    const rate = githubLimiter.check(ip);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      sendJson(res, 429, { error: `Rate limit exceeded. Try again in ${rate.retryAfterSec}s.` }, requestId);
      return;
    }

    const parsed = parsePublicGithubUrl(body.repoUrl);
    if (!parsed.ok) {
      sendJson(res, 400, { error: parsed.error }, requestId);
      return;
    }

    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);

    try {
      const report = await scanPublicGithubRepo({
        cloneUrl: parsed.cloneUrl,
        slug: parsed.slug,
        bloodBin: opts.bloodBin,
        signal: ac.signal,
      });
      if (!res.writableEnded) {
        logEvent('info', 'github_scan_complete', {
          requestId,
          slug: parsed.slug,
          durationMs: Date.now() - started,
        });
        sendJson(res, 200, report, requestId);
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError' || ac.signal.aborted) {
        return;
      }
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
    } finally {
      res.off('close', onClose);
    }
  }

  return { handleConfig, handleScan, handleGithubScan };
}

export function bloodScanPlugin(): Plugin {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const bloodBin = path.join(repoRoot, 'engine', 'bloodscan');
  const defaultAllowRoot = path.join(os.homedir(), 'Desktop', 'codeSpace');
  const allowRoot = process.env.BLOODSCAN_ALLOW_ROOT
    ? path.resolve(process.env.BLOODSCAN_ALLOW_ROOT)
    : fs.existsSync(defaultAllowRoot)
      ? defaultAllowRoot
      : repoRoot;

  const { handleConfig, handleScan, handleGithubScan } = createApiHandlers({
    repoRoot,
    allowRoot,
    bloodBin,
    checkoutUrl: process.env.BLOODSCAN_CHECKOUT_URL ?? '',
  });

  const register = (middlewares: { use: (route: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => void }) => {
    middlewares.use('/api/config', handleConfig);
    middlewares.use('/api/scan-github', (req, res) => {
      void handleGithubScan(req, res);
    });
    middlewares.use('/api/scan', (req, res) => {
      void handleScan(req, res);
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
