// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  classifyGithubScanError,
  ConcurrencyGate,
  FixedWindowRateLimiter,
  parsePublicGithubUrl,
  ReportCache,
} from './githubScan';

describe('parsePublicGithubUrl', () => {
  it('rejects empty, non-https, or non-github.com URLs', () => {
    expect(parsePublicGithubUrl('')).toEqual({ ok: false, error: 'Enter a public GitHub repository URL.' });
    expect(parsePublicGithubUrl('http://github.com/a/b').ok).toBe(false);
    expect(parsePublicGithubUrl('https://gitlab.com/a/b').ok).toBe(false);
    expect(parsePublicGithubUrl('https://github.com.evil.com/a/b').ok).toBe(false);
    expect(parsePublicGithubUrl('https://127.0.0.1/a/b').ok).toBe(false);
    expect(parsePublicGithubUrl('https://user:pass@github.com/a/b').ok).toBe(false);
  });

  it('rejects invalid owner/repo paths and query/fragment payloads', () => {
    expect(parsePublicGithubUrl('https://github.com/only-owner').ok).toBe(false);
    expect(parsePublicGithubUrl('https://github.com/a/b/tree/main').ok).toBe(false);
    expect(parsePublicGithubUrl('https://github.com/a/b?foo=bar').ok).toBe(false);
    expect(parsePublicGithubUrl('https://github.com/../b').ok).toBe(false);
  });

  it('normalizes valid public GitHub repo URLs', () => {
    expect(parsePublicGithubUrl('https://github.com/jtr-code/bloodscan')).toEqual({
      ok: true,
      cloneUrl: 'https://github.com/jtr-code/bloodscan.git',
      slug: 'jtr-code/bloodscan',
    });
    expect(parsePublicGithubUrl('https://github.com/jtr-code/bloodscan.git/')).toEqual({
      ok: true,
      cloneUrl: 'https://github.com/jtr-code/bloodscan.git',
      slug: 'jtr-code/bloodscan',
    });
  });
});

describe('FixedWindowRateLimiter', () => {
  it('blocks requests exceeding the window quota', () => {
    let now = 1000;
    const limiter = new FixedWindowRateLimiter(2, 60_000, () => now);
    expect(limiter.check('127.0.0.1').allowed).toBe(true);
    expect(limiter.check('127.0.0.1').allowed).toBe(true);
    const blocked = limiter.check('127.0.0.1');
    expect(blocked.allowed).toBe(false);
    now += 61_000;
    expect(limiter.check('127.0.0.1').allowed).toBe(true);
  });

  it('evicts oldest keys cleanly to enforce maxEntries memory ceiling', () => {
    const limiter = new FixedWindowRateLimiter(1, 60_000, () => 1000, 2);
    expect(limiter.check('ip-1').allowed).toBe(true);
    expect(limiter.check('ip-2').allowed).toBe(true);
    expect(limiter.check('ip-3').allowed).toBe(true); // evicts ip-1 to stay within cap
    expect(limiter.check('ip-2').allowed).toBe(false);
    expect(limiter.check('ip-1').allowed).toBe(true);
  });
});

describe('classifyGithubScanError', () => {
  it('maps timeouts to 504, missing/private repos to 404, and buffer overflows to 413', () => {
    expect(classifyGithubScanError({ killed: true, signal: 'SIGTERM' }).status).toBe(504);
    expect(
      classifyGithubScanError({ stderr: 'remote: Repository not found.\nfatal: repository not found' }).status,
    ).toBe(404);
    expect(classifyGithubScanError({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }).status).toBe(413);
    expect(classifyGithubScanError({ code: 'REPO_QUOTA_EXCEEDED', message: 'too big' }).status).toBe(413);
    expect(classifyGithubScanError(new Error('unexpected')).status).toBe(502);
  });
});

describe('ReportCache & ConcurrencyGate', () => {
  it('caches values with TTL expiration, byte budget, and LRU eviction', () => {
    let now = 1000;
    const cache = new ReportCache<string>(2, 10_000, 1024, () => now);
    cache.set('a/b', 'report-ab');
    cache.set('c/d', 'report-cd');
    expect(cache.get('a/b')).toBe('report-ab'); // refreshes a/b as MRU
    cache.set('e/f', 'report-ef'); // evicts c/d
    expect(cache.get('c/d')).toBeNull();
    expect(cache.get('a/b')).toBe('report-ab');

    now += 11_000;
    expect(cache.get('a/b')).toBeNull();

    const tinyByteCache = new ReportCache<string>(10, 10_000, 20, () => now);
    tinyByteCache.set('k1', '123456789', 12);
    tinyByteCache.set('k2', 'abcdefghi', 12); // exceeds 20 byte budget -> evicts k1
    expect(tinyByteCache.get('k1')).toBeNull();
    expect(tinyByteCache.get('k2')).toBe('abcdefghi');
  });

  it('caps concurrent clones and releases slots idempotently', () => {
    const gate = new ConcurrencyGate(2);
    const r1 = gate.tryAcquire();
    const r2 = gate.tryAcquire();
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(gate.tryAcquire()).toBeNull();

    r1?.();
    r1?.(); // idempotent double release
    expect(gate.tryAcquire()).not.toBeNull();
  });
});
