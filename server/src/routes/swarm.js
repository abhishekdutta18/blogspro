/**
 * routes/swarm.js — the admin portal's Intelligence Swarm actions, POST /api/data/swarm/<action>.
 * Admin only (the caller has checked). dispatch starts a pulse run on the content VPS, telemetry
 * reports what the pipeline logged, archive moves old log records out of the live collections.
 */
import { HttpError, readJson, sendJson, log } from '../http.js';
import { isPulseFrequency } from '../pulse.js';

const DAY_MS = 86_400_000;
const ARCHIVE_AFTER_MS = 90 * DAY_MS;
const ARCHIVED_COLLECTIONS = ['telemetry_logs', 'ai_reinforcement_ledger'];
const ARCHIVE_BATCH = 500;
const HISTORY_LENGTH = 50;
/** A run that logged nothing for this long is treated as no longer active. */
const ACTIVE_WINDOW_MS = 30 * 60_000;
const FINISHED_STATUSES = new Set(['success', 'error', 'failed', 'failure']);
const FINISHED_EVENT = /(COMPLETE|SUCCESS|FAILURE|FAILED)$/;

const nowOf = ctx => (ctx.now ?? Date.now)();
const stampOf = doc => doc.timestamp ?? doc.createdAt ?? null;

async function dispatch(ctx) {
  if (!ctx.pulse) throw new HttpError(503, 'Dispatch is not configured on this server.');
  const { frequency } = await readJson(ctx.req);
  if (!isPulseFrequency(frequency)) throw new HttpError(400, 'Frequency must be hourly, daily or weekly.');
  if (!ctx.limits.dispatch.allow(ctx.user.id)) throw new HttpError(429, 'Too many dispatches. Try again later.');
  try {
    await ctx.pulse(frequency);
  } catch (error) {
    log('error', 'pulse dispatch failed', { frequency, cause: error.message });
    throw new HttpError(502, 'Could not start the pulse run. Check the API server log.');
  }
  sendJson(ctx.res, 200, { started: true, frequency, startedAt: new Date(nowOf(ctx)).toISOString() });
}

const toEntry = doc => ({
  stage: doc.event ?? 'EVENT', message: doc.message ?? '', status: doc.status ?? 'info',
  frequency: doc.frequency ?? null, timestamp: stampOf(doc)
});

function isFinished(entry) {
  return FINISHED_STATUSES.has(entry.status) || FINISHED_EVENT.test(entry.stage);
}

function telemetry(ctx) {
  const newestFirst = ctx.documents.list('telemetry_logs', { orderBy: 'timestamp desc', limit: HISTORY_LENGTH });
  const history = newestFirst.map(toEntry).reverse();
  const latest = history.at(-1) ?? null;
  const age = latest?.timestamp ? nowOf(ctx) - Date.parse(latest.timestamp) : Infinity;
  const active = Boolean(latest) && !isFinished(latest) && age < ACTIVE_WINDOW_MS;
  sendJson(ctx.res, 200, { history, latest, active });
}

function archive(ctx) {
  const cutoff = nowOf(ctx) - ARCHIVE_AFTER_MS;
  const isOld = doc => {
    const stamp = Date.parse(stampOf(doc));
    return Number.isFinite(stamp) && stamp < cutoff;
  };
  let moved = 0;
  for (const collection of ARCHIVED_COLLECTIONS) {
    for (let batch = ctx.documents.list(collection, { limit: ARCHIVE_BATCH, filter: isOld }); batch.length; batch = ctx.documents.list(collection, { limit: ARCHIVE_BATCH, filter: isOld })) {
      for (const doc of batch) {
        // Upsert, so a run that stopped half way can be repeated without a duplicate-id error.
        ctx.documents.upsert(`${collection}_archive`, doc.id, doc);
        ctx.documents.remove(collection, doc.id);
        moved += 1;
      }
    }
  }
  sendJson(ctx.res, 200, { success: true, moved });
}

const ACTIONS = { dispatch, telemetry, archive };

/** @returns {Promise<void>} */
export async function handleSwarm(ctx, action) {
  const handler = ACTIONS[action];
  if (!handler) throw new HttpError(404, `Unknown swarm action "${action}".`);
  return handler(ctx);
}
