import { readFileSync } from 'node:fs';

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/**
 * The commit this build was deployed from, as written to server/REVISION by the deploy workflow.
 * @param {string | URL} file
 * @returns {string | null} null when the file is missing (local runs) or does not hold a full commit SHA
 */
export function readRevision(file = new URL('../REVISION', import.meta.url)) {
  try {
    const value = readFileSync(file, 'utf8').trim();
    return COMMIT_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}
