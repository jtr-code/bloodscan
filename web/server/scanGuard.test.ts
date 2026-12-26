import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateScanPath } from './scanGuard';

describe('validateScanPath', () => {
  let rootDir: string;
  let insideDir: string;
  let insideFile: string;
  let outsideDir: string;
  let escapeSymlink: string;

  beforeAll(() => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodscan-guard-'));
    rootDir = path.join(base, 'allowed');
    outsideDir = path.join(base, 'outside');
    insideDir = path.join(rootDir, 'repo');
    insideFile = path.join(insideDir, 'README.md');
    escapeSymlink = path.join(rootDir, 'escape-link');

    fs.mkdirSync(insideDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(insideFile, '# hi\n');
    fs.symlinkSync(outsideDir, escapeSymlink);
  });

  afterAll(() => {
    const base = path.dirname(rootDir);
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('rejects non-string or empty paths with 400', () => {
    expect(validateScanPath(undefined, rootDir)).toEqual({
      ok: false,
      status: 400,
      error: 'A directory path is required.',
    });
    expect(validateScanPath('   ', rootDir)).toEqual({
      ok: false,
      status: 400,
      error: 'A directory path is required.',
    });
  });

  it('rejects null bytes with 400', () => {
    expect(validateScanPath(`${insideDir}\0evil`, rootDir)).toEqual({
      ok: false,
      status: 400,
      error: 'Invalid characters in path.',
    });
  });

  it('rejects paths outside the allowed root (including .. traversal) with 403', () => {
    const res = validateScanPath(path.join(rootDir, '..', 'outside'), rootDir);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it('rejects symlink escapes and nested missing paths under symlinks with 403', () => {
    const direct = validateScanPath(escapeSymlink, rootDir);
    expect(direct.ok).toBe(false);
    if (!direct.ok) expect(direct.status).toBe(403);

    const nested = validateScanPath(path.join(escapeSymlink, 'nonexistent', 'sub'), rootDir);
    expect(nested.ok).toBe(false);
    if (!nested.ok) expect(nested.status).toBe(403);
  });

  it('rejects non-existent paths with 404', () => {
    const res = validateScanPath(path.join(rootDir, 'missing-dir'), rootDir);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(404);
  });

  it('rejects file paths (non-directories) with 400', () => {
    const res = validateScanPath(insideFile, rootDir);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
  });

  it('accepts a valid directory inside the allowed root', () => {
    const res = validateScanPath(insideDir, rootDir);
    expect(res).toEqual({
      ok: true,
      resolved: fs.realpathSync(insideDir),
    });
  });
});
