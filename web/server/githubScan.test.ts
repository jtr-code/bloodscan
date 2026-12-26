// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { classifyGithubScanError, FixedWindowRateLimiter, parsePublicGithubUrl } from './githubScan';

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
});

describe('classifyGithubScanError', () => {
  it('maps timeouts to 504, missing/private repos to 404, and buffer overflows to 413', () => {
    expect(classifyGithubScanError({ killed: true, signal: 'SIGTERM' }).status).toBe(504);
    expect(
      classifyGithubScanError({ stderr: 'remote: Repository not found.\nfatal: repository not found' }).status,
    ).toBe(404);
    expect(classifyGithubScanError({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }).status).toBe(413);
    expect(classifyGithubScanError(new Error('unexpected')).status).toBe(502);
  });
});
