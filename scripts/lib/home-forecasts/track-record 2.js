/**
 * The daily track-record step: records the calls just published (forecasts and briefing stances) in the
 * append-only ledger, grades every call whose outcome has arrived, and rewrites the public scorecard.
 * Files next to forecasts.json: forecast-ledger.jsonl (calls), forecast-grades.jsonl (outcomes, written once),
 * forecast-scorecard.json (summary). A ledger that fails verification stops the step and is left as found.
 */
import path from 'node:path';
import { appendNew, callsFromBriefings, callsFromForecasts, readChain } from './ledger.js';
import { gradeCalls, historiesOf } from './grade.js';
import { summarize } from './scorecard.js';
import { writeJsonAtomically } from '../json-file.js';

export const BRIEFINGS_URL = 'https://blogspro.in/briefings/hourly/index.json';
const REQUEST_TIMEOUT_MS = 15_000;

/** The public briefing index, or [] (with a warning) when it cannot be read. */
export async function fetchBriefingIndex(fetchImpl, url = BRIEFINGS_URL) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const index = await res.json();
    return Array.isArray(index) ? index : [];
  } catch (error) {
    console.warn(`⚠️ [Forecasts] briefing index unavailable: ${error.message}`);
    return [];
  }
}

/** `fresh` holds only sections forecast in this run; `published` is the whole file (its histories grade). */
export function updateTrackRecord({ dir, fresh, published, briefings, now }) {
  const callsFile = path.join(dir, 'forecast-ledger.jsonl');
  const gradesFile = path.join(dir, 'forecast-grades.jsonl');
  appendNew(callsFile, [...callsFromForecasts(fresh), ...callsFromBriefings(briefings)]);
  const { records: calls, head } = readChain(callsFile);
  const done = readChain(gradesFile).records;
  const added = gradeCalls({ calls, gradedIds: new Set(done.map((g) => g.id)), histories: historiesOf(published), now });
  appendNew(gradesFile, added);
  const summary = summarize({ calls, grades: [...done, ...added], confidence: published.confidence ?? 0.8, now, ledger: { head, total: calls.length } });
  writeJsonAtomically(path.join(dir, 'forecast-scorecard.json'), summary);
}
