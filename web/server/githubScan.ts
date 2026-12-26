import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SLUG_SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/;

export type GithubUrlResult =
  | { ok: true; cloneUrl: string; slug: string }
  | { ok: false; error: string };

export function parsePublicGithubUrl(raw: unknown): GithubUrlResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, error: 'Enter a public GitHub repository URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format. Example: https://github.com/owner/repo' };
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
    return { ok: false, error: 'Only public https://github.com/<owner>/<repo> URLs are supported.' };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, error: 'URL must not contain credentials, query strings, or fragments.' };
  }

  const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length !== 2) {
    return { ok: false, error: 'Use a repository root URL: https://github.com/<owner>/<repo>' };
  }

  const owner = parts[0];
  const repo = parts[1].endsWith('.git') ? parts[1].slice(0, -4) : parts[1];

  if (!SLUG_SEGMENT.test(owner) || !SLUG_SEGMENT.test(repo) || owner.includes('..') || repo.includes('..')) {
    return { ok: false, error: 'Invalid GitHub owner or repository name.' };
  }

  const slug = `${owner}/${repo}`;
  return {
    ok: true,
    cloneUrl: `https://github.com/${slug}.git`,
    slug,
  };
}

export class FixedWindowRateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  check(key: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const t = this.now();
    if (this.hits.size > 1000) {
      for (const [k, v] of this.hits) {
        if (v.resetAt <= t) this.hits.delete(k);
      }
    }

    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return { allowed: true };
    }

    if (entry.count >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - t) / 1000));
      return { allowed: false, retryAfterSec };
    }

    entry.count += 1;
    return { allowed: true };
  }
}

export class ReportCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }
}

export class ConcurrencyGate {
  private active = 0;

  constructor(private readonly maxConcurrent: number) {}

  tryAcquire(): (() => void) | null {
    if (this.active >= this.maxConcurrent) return null;
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
    };
  }
}

const CLONE_TIMEOUT_MS = 90_000;
const GITHUB_SCAN_TIMEOUT_MS = 30_000;
const GITHUB_SCAN_MAX_BUFFER = 15 * 1024 * 1024;

export function classifyGithubScanError(err: unknown): { status: number; message: string } {
  const e = (err ?? {}) as { killed?: boolean; code?: string; stderr?: string };
  if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return { status: 413, message: 'Scan output exceeded the 15 MiB size limit.' };
  }
  if (e.killed || e.code === 'ETIMEDOUT') {
    return { status: 504, message: 'Repository clone or scan timed out.' };
  }
  const stderr = typeof e.stderr === 'string' ? e.stderr.toLowerCase() : '';
  if (
    stderr.includes('repository not found') ||
    stderr.includes('could not read username') ||
    stderr.includes('authentication failed')
  ) {
    return { status: 404, message: 'Repository not found or not publicly accessible.' };
  }
  return { status: 502, message: 'Unable to clone or scan that public GitHub repository.' };
}

export async function scanPublicGithubRepo(opts: {
  cloneUrl: string;
  slug: string;
  bloodBin: string;
  signal: AbortSignal;
}): Promise<Record<string, unknown>> {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodscan-gh-'));
  const cloneDir = path.join(tmpBase, 'repo');

  try {
    await execFileAsync(
      'git',
      [
        'clone',
        '--depth=1',
        '--single-branch',
        '--config',
        'core.symlinks=false',
        '--',
        opts.cloneUrl,
        cloneDir,
      ],
      {
        timeout: CLONE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        signal: opts.signal,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
    );

    const { stdout } = await execFileAsync(opts.bloodBin, [cloneDir, '--json'], {
      timeout: GITHUB_SCAN_TIMEOUT_MS,
      maxBuffer: GITHUB_SCAN_MAX_BUFFER,
      signal: opts.signal,
    });

    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    parsed.root = opts.slug;
    return parsed;
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}
