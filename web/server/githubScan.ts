import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

  const slug = `${owner}/${repo}`.toLowerCase();
  return {
    ok: true,
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
    slug,
  };
}

export class FixedWindowRateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
    private readonly maxEntries = 10_000,
  ) {}

  check(key: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      if (this.hits.size >= this.maxEntries) {
        for (const [k, v] of this.hits) {
          if (v.resetAt <= t) this.hits.delete(k);
        }
        while (this.hits.size >= this.maxEntries) {
          const oldest = this.hits.keys().next().value;
          if (oldest === undefined) break;
          this.hits.delete(oldest);
        }
      }
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return { allowed: true };
    }

    if (entry.count >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - t) / 1000));
      return { allowed: false, retryAfterSec };
    }

    this.hits.delete(key);
    entry.count += 1;
    this.hits.set(key, entry);
    return { allowed: true };
  }
}

export class ReportCache<T> {
  private readonly store = new Map<string, { value: T; bytes: number; expiresAt: number }>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
    private readonly maxTotalBytes = 32 * 1024 * 1024,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
      this.store.delete(key);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, sizeBytes?: number): void {
    const bytes = sizeBytes ?? Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > this.maxTotalBytes) return;

    const existing = this.store.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
      this.store.delete(key);
    }

    while (
      this.store.size > 0 &&
      (this.store.size >= this.maxEntries || this.totalBytes + bytes > this.maxTotalBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.store.get(oldestKey);
      if (oldest) this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes);
      this.store.delete(oldestKey);
    }

    this.store.set(key, { value, bytes, expiresAt: this.now() + this.ttlMs });
    this.totalBytes += bytes;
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

const CLONE_TIMEOUT_MS = 60_000;
const GITHUB_SCAN_TIMEOUT_MS = 30_000;
const GITHUB_SCAN_MAX_BUFFER = 15 * 1024 * 1024;
const MAX_CLONE_CHECKOUT_BYTES = 150 * 1024 * 1024;
const MAX_CLONE_FILES = 25_000;
const activeTempDirs = new Set<string>();

export function cleanupStaleTempDirs(maxAgeMs = 120_000, baseDir = os.tmpdir()): number {
  let removed = 0;
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(baseDir)) {
      if (!name.startsWith('bloodscan-gh-')) continue;
      const full = path.join(baseDir, name);
      if (activeTempDirs.has(full)) continue;
      try {
        const st = fs.lstatSync(full);
        if (st.isDirectory() && now - st.mtimeMs > maxAgeMs) {
          fs.rmSync(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Ignore concurrent cleanup races.
      }
    }
  } catch {
    // Ignore unwritable temp enumeration errors cleanly.
  }
  return removed;
}

/** Total size on disk inside temp dir (including .git pack data during clone). */
export function treeBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += treeBytes(full);
      else if (entry.isFile()) total += fs.lstatSync(full).size;
    }
  } catch {
    // git renames temp packfiles mid-walk; next tick captures updated sizes.
  }
  return total;
}

function measureDirWithinQuota(rootDir: string, maxBytes: number, maxFiles: number): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const stack = [rootDir];

  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.isSymbolicLink()) continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files += 1;
        if (files > maxFiles) {
          throw Object.assign(new Error('Repository exceeds maximum file count limit.'), {
            code: 'REPO_QUOTA_EXCEEDED',
          });
        }
        try {
          bytes += fs.lstatSync(full).size;
        } catch {
          continue;
        }
        if (bytes > maxBytes) {
          throw Object.assign(new Error('Repository checkout exceeds maximum size limit.'), {
            code: 'REPO_QUOTA_EXCEEDED',
          });
        }
      }
    }
  }
  return { bytes, files };
}

function execDetachedGroup(
  cmd: string,
  args: string[],
  opts: {
    timeoutMs: number;
    maxBuffer: number;
    signal?: AbortSignal;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: opts.env,
    });

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let outLen = 0;
    let errLen = 0;
    let settled = false;

    const killGroup = () => {
      if (!child.pid) return;
      try {
        if (process.platform !== 'win32') {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        // Process already exited.
      }
    };

    const failWith = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      reject(err);
    };

    const timer = setTimeout(() => {
      killGroup();
      failWith(Object.assign(new Error('Command timed out.'), { killed: true, code: 'ETIMEDOUT' }));
    }, opts.timeoutMs);

    const onAbort = () => {
      killGroup();
      failWith(Object.assign(new Error('Operation aborted.'), { name: 'AbortError' }));
    };

    if (opts.signal?.aborted) {
      onAbort();
      return;
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      outLen += chunk.length;
      if (outLen > opts.maxBuffer) {
        killGroup();
        failWith(
          Object.assign(new Error('Output exceeded maxBuffer.'), {
            code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
          }),
        );
        return;
      }
      outChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      errLen += chunk.length;
      if (errLen <= 256 * 1024) {
        errChunks.push(chunk);
      }
    });

    child.on('error', (err) => {
      killGroup();
      failWith(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8');
      if (code !== 0) {
        reject(Object.assign(new Error(`Exited with code ${code}`), { code, stderr }));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export function classifyGithubScanError(err: unknown): { status: number; message: string } {
  const e = (err ?? {}) as { killed?: boolean; code?: string | number; stderr?: string; message?: string };
  if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || e.code === 'REPO_QUOTA_EXCEEDED') {
    return {
      status: 413,
      message: e.code === 'REPO_QUOTA_EXCEEDED'
        ? (e.message ?? 'Repository exceeded the 150 MiB / 25,000-file safety limit.')
        : 'Scan output exceeded the 15 MiB size limit.',
    };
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
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodscan-gh-'));
  activeTempDirs.add(tmpBase);
  const cloneDir = path.join(tmpBase, 'repo');

  try {
    const quota = new AbortController();
    const watchdog = setInterval(() => {
      if (treeBytes(tmpBase) > MAX_CLONE_CHECKOUT_BYTES) quota.abort();
    }, 250);
    await execDetachedGroup(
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
        timeoutMs: CLONE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        signal: opts.signal ? AbortSignal.any([opts.signal, quota.signal]) : quota.signal,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
    )
      .catch((err) => {
        if (!quota.signal.aborted) throw err;
        throw Object.assign(new Error('Repository exceeds the 150 MiB download limit.'), {
          code: 'REPO_QUOTA_EXCEEDED',
        });
      })
      .finally(() => clearInterval(watchdog));

    if (treeBytes(tmpBase) > MAX_CLONE_CHECKOUT_BYTES) {
      throw Object.assign(new Error('Repository exceeds the 150 MiB download limit.'), {
        code: 'REPO_QUOTA_EXCEEDED',
      });
    }
    measureDirWithinQuota(cloneDir, MAX_CLONE_CHECKOUT_BYTES, MAX_CLONE_FILES);

    const usePrlimit = process.platform === 'linux' && fs.existsSync('/usr/bin/prlimit');
    const scanCmd = usePrlimit ? '/usr/bin/prlimit' : opts.bloodBin;
    const scanArgs = usePrlimit
      ? ['--as=536870912', '--cpu=20', opts.bloodBin, cloneDir, '--json']
      : [cloneDir, '--json'];

    const { stdout } = await execDetachedGroup(scanCmd, scanArgs, {
      timeoutMs: GITHUB_SCAN_TIMEOUT_MS,
      maxBuffer: GITHUB_SCAN_MAX_BUFFER,
      signal: opts.signal,
    });

    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    parsed.root = opts.slug;
    return parsed;
  } finally {
    activeTempDirs.delete(tmpBase);
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}
