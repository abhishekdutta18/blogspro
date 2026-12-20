#!/usr/bin/env node
// Writes version.json into a build directory so a deploy can prove which commit the public site serves.
// Usage: node scripts/deploy/write-version.mjs <dir> <commit-sha>
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

export function buildVersionInfo(commit, now = new Date()) {
  if (!COMMIT_PATTERN.test(commit ?? '')) {
    throw new Error(`commit must be a 40-character hex SHA, got: ${commit}`);
  }
  return { commit, builtAt: now.toISOString() };
}

export async function writeVersionFile(dir, commit, now = new Date()) {
  const info = buildVersionInfo(commit, now);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'version.json');
  await writeFile(file, `${JSON.stringify(info)}\n`);
  return { file, info };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, commit] = process.argv.slice(2);
  if (!dir || !commit) {
    console.error('usage: write-version.mjs <dir> <commit-sha>');
    process.exit(64);
  }
  try {
    const { file, info } = await writeVersionFile(dir, commit);
    console.log(`wrote ${file}: ${info.commit}`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
