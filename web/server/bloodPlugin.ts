import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { validateScanPath } from './scanGuard';

const execFileAsync = promisify(execFile);
const MAX_BODY_BYTES = 16 * 1024;
const SCAN_TIMEOUT_MS = 15_000;
const SCAN_MAX_BUFFER = 5 * 1024 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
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

export function bloodScanPlugin(): Plugin {
  const repoRoot = path.resolve(process.cwd(), '..');
  const bloodBin = path.join(repoRoot, 'engine', 'bloodscan');
  const defaultAllowRoot = path.join(os.homedir(), 'Desktop', 'codeSpace');
  const allowRoot = process.env.BLOODSCAN_ALLOW_ROOT
    ? path.resolve(process.env.BLOODSCAN_ALLOW_ROOT)
    : fs.existsSync(defaultAllowRoot)
      ? defaultAllowRoot
      : repoRoot;

  return {
    name: 'bloodscan-api',
    configureServer(server) {
      server.middlewares.use('/api/config', (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed.' });
          return;
        }
        sendJson(res, 200, {
          defaultRoot: repoRoot,
          allowRoot,
          presets: [
            { label: 'blood-prototype', path: repoRoot },
            { label: 'engine (Blood)', path: path.join(repoRoot, 'engine') },
            { label: 'web (React 19)', path: path.join(repoRoot, 'web') },
            { label: 'docs', path: path.join(repoRoot, 'docs') },
          ],
        });
      });

      server.middlewares.use('/api/scan', async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed.' });
          return;
        }

        if (!fs.existsSync(bloodBin)) {
          sendJson(res, 503, {
            error: 'Blood scanner binary not found. Run `blood build --release -o bloodscan` inside engine/.',
          });
          return;
        }

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          const status = (err as { status?: number }).status ?? 400;
          const message = err instanceof Error ? err.message : 'Invalid request.';
          sendJson(res, status, { error: message });
          return;
        }

        const guard = validateScanPath(body.targetPath, allowRoot);
        if (!guard.ok) {
          sendJson(res, guard.status, { error: guard.error });
          return;
        }

        try {
          const { stdout } = await execFileAsync(bloodBin, [guard.resolved, '--json'], {
            timeout: SCAN_TIMEOUT_MS,
            maxBuffer: SCAN_MAX_BUFFER,
          });
          const report: unknown = JSON.parse(stdout);
          sendJson(res, 200, report);
        } catch (err) {
          console.error('[bloodscan-api] scan failed:', err);
          sendJson(res, 500, { error: 'Blood scanner failed to analyze the target directory.' });
        }
      });
    },
  };
}
