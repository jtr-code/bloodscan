import fs from 'node:fs';
import path from 'node:path';

export type ScanGuardResult =
  | { ok: true; resolved: string }
  | { ok: false; status: number; error: string };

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

  const isInsideLexical = (p: string): boolean =>
    p === rootReal ||
    p.startsWith(rootReal + path.sep) ||
    p === allowAbs ||
    p.startsWith(allowAbs + path.sep);

  let targetReal: string;
  try {
    targetReal = fs.realpathSync(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      const lexical = path.resolve(candidate);
      if (!isInsideLexical(lexical)) {
        return { ok: false, status: 403, error: 'Path is outside the allowed workspace root.' };
      }
      try {
        const parentReal = fs.realpathSync(path.dirname(lexical));
        if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
          return { ok: false, status: 403, error: 'Path is outside the allowed workspace root.' };
        }
      } catch {
        // Parent also missing; lexical already verified within allowRoot.
      }
      return { ok: false, status: 404, error: 'Directory not found.' };
    }
    return { ok: false, status: 400, error: 'Unable to resolve target path.' };
  }

  if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) {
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
