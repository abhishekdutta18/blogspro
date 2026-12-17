import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readRevision } from '../src/revision.js';

const SHA = 'a'.repeat(40);
const fileWith = (text) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'rev-')), 'REVISION');
  writeFileSync(file, text);
  return file;
};

test('readRevision returns the commit written by the deploy', () => {
  assert.equal(readRevision(fileWith(`${SHA}\n`)), SHA);
});

test('readRevision returns null for a missing file or anything but a full SHA', () => {
  assert.equal(readRevision(path.join(tmpdir(), 'no-such-revision')), null);
  assert.equal(readRevision(fileWith('old-release')), null);
  assert.equal(readRevision(fileWith('')), null);
});
