import fs from 'node:fs';
import path from 'node:path';

export type ScanGuardResult =
  | { ok: true; resolved: string }
  | { ok: false; status: number; error: string };

function isWithinRoot(target: string, root: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

function findNearestExistingRealpath(startPath: string): string | null {
  let current = startPath;
  while (true) {
    try {
      return fs.realpathSync(current);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        return null;
      }
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

export function validateScanPath(
  rawPath: unknown,
  allowRoot: string,
): ScanGuardResult {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return { ok: false, status: 400, error: 'A directory path is required.' };
  }
  if (rawPath.includes('\0')) {
    return { ok: false, status: 400, error: 'Invalid characters in path.' };
  }

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(allowRoot);
  } catch {
    return { ok: false, status: 500, error: 'Configured allow root is unavailable.' };
  }

  const allowAbs = path.resolve(allowRoot);
  const candidate = path.isAbsolute(rawPath.trim())
    ? rawPath.trim()
    : path.resolve(rootReal, rawPath.trim());
  const lexical = path.resolve(candidate);

  // Reject lexically out-of-root paths before touching the filesystem so EACCES/ENOENT never leak existence.
  if (!isWithinRoot(lexical, rootReal) && !isWithinRoot(lexical, allowAbs)) {
    return { ok: false, status: 403, error: 'Path is outside the allowed workspace root.' };
  }

  let targetReal: string;
  try {
    targetReal = fs.realpathSync(lexical);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      const ancestorReal = findNearestExistingRealpath(path.dirname(lexical));
      if (ancestorReal !== null && !isWithinRoot(ancestorReal, rootReal)) {
        return { ok: false, status: 403, error: 'Path is outside the allowed workspace root.' };
      }
      return { ok: false, status: 404, error: 'Directory not found.' };
    }
    return { ok: false, status: 400, error: 'Unable to resolve target path.' };
  }

  if (!isWithinRoot(targetReal, rootReal)) {
    return { ok: false, status: 403, error: 'Path is outside the allowed workspace root.' };
  }

  try {
    if (!fs.statSync(targetReal).isDirectory()) {
      return { ok: false, status: 400, error: 'Target path must be a directory.' };
    }
  } catch {
    return { ok: false, status: 400, error: 'Unable to inspect target path.' };
  }

  return { ok: true, resolved: targetReal };
}
