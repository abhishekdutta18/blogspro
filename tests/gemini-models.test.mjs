/**
 * Model selection comes from what the key can call, so a model Google retires drops out by itself.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  GEMINI_PREFERENCE, listGenerateModels, selectModels, markRetired, resolveGeminiModels, resetGeminiModelState,
} from '../scripts/lib/gemini-models.js';

const KEY = 'AIzaSyTestKeyForModelListing0000000000';
const text = (name) => ({ name: `models/${name}`, supportedGenerationMethods: ['generateContent', 'countTokens'] });
const lister = (models) => async () => models;

beforeEach(() => resetGeminiModelState());

test('listGenerateModels keeps only models that can generate content and strips the models/ prefix', async () => {
  const ids = await listGenerateModels(KEY, {
    lister: lister([text('gemini-2.5-flash'), { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }]),
  });
  assert.deepEqual(ids, ['gemini-2.5-flash']);
});

test('listGenerateModels caches per key and returns null when the list call fails', async () => {
  let calls = 0;
  const counting = async () => { calls += 1; return [text('gemini-2.5-flash')]; };
  await listGenerateModels(KEY, { lister: counting });
  await listGenerateModels(KEY, { lister: counting });
  assert.equal(calls, 1);

  resetGeminiModelState();
  const failing = async () => { throw new Error('HTTP 500'); };
  assert.equal(await listGenerateModels(KEY, { lister: failing }), null);
});

test('a retired id drops out because Google no longer lists it', async () => {
  const available = ['gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemma-4-31b-it'];
  const picked = selectModels(['gemini-3.1-flash-lite-preview', 'gemini-3.1-flash-lite', 'gemma-4-31b-it'], available);
  assert.deepEqual(picked, ['gemini-3.1-flash-lite', 'gemma-4-31b-it']);
});

test('a versioned id counts as the same model, but -lite and -image are different models', () => {
  assert.deepEqual(selectModels(['gemini-2.5-flash'], ['gemini-2.5-flash-001']), ['gemini-2.5-flash-001']);
  assert.deepEqual(selectModels(['gemini-2.5-flash'], ['gemini-2.5-flash-lite', 'gemini-2.5-flash-image']), []);
});

test('preference order is kept and an unknown list returns the preference as is', () => {
  assert.deepEqual(selectModels(['b', 'a'], ['a', 'b']), ['b', 'a']);
  assert.deepEqual(selectModels(['b', 'a'], null), ['b', 'a']);
});

test('a model that answered not found is skipped for a day, then tried again', () => {
  const now = 1_000_000;
  markRetired('gemini-2.5-flash', now);
  assert.deepEqual(selectModels(['gemini-2.5-flash', 'gemma-4-31b-it'], null, now + 1000), ['gemma-4-31b-it']);
  assert.deepEqual(selectModels(['gemini-2.5-flash'], null, now + 25 * 60 * 60 * 1000), ['gemini-2.5-flash']);
});

test('resolveGeminiModels puts the requested model first and never returns an empty list', async () => {
  const available = GEMINI_PREFERENCE.slice();
  const withFirst = await resolveGeminiModels(KEY, 'gemma-4-31b-it', { lister: lister(available.map(text)) });
  assert.equal(withFirst[0], 'gemma-4-31b-it');
  assert.equal(new Set(withFirst).size, withFirst.length);

  resetGeminiModelState();
  const nothingMatches = await resolveGeminiModels(KEY, null, { lister: lister([text('some-other-model')]) });
  assert.deepEqual(nothingMatches, [...GEMINI_PREFERENCE]);
});
