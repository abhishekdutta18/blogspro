/**
 * Editor desk — the MiroFish panel idea applied after the writer. Three editor personas each read the sections
 * they own and propose exact find/replace edits as JSON; code, not a fourth model, acts as chief editor and keeps
 * only the edits it can verify (the text exists once, any new figure is in the data, the meaning is not reversed, no
 * brand name or markup).
 *
 * It runs on its own Groq model and key (GROQ_API_KEY_2, openai/gpt-oss-20b), outside the AI fleet, so a failing
 * editor never spends the writers' quota or stalls a run in fleet-recovery pauses. Calls go one at a time and are
 * paced to Groq's tokens-per-minute limit. Any failure publishes the writer's text unchanged.
 */

import { dataFor } from './editor-data.js';
import { extractJson } from './json-reply.js';
import { losesContent } from './deletion-guard.js';
import { reversesMeaning } from './meaning-guard.js';

export const EDITOR_MODEL = 'openai/gpt-oss-20b';
/** Reply cap sent with each call. Groq counts it against the per-minute limit, so it stays well under it. */
export const EDITOR_MAX_REPLY_TOKENS = 1500;
/** Groq free-tier tokens per minute for the editor model (x-ratelimit-limit-tokens, checked 9 Dec 2026). */
const TOKENS_PER_MINUTE = 8000;
/** Room for one prompt: the per-minute limit less the reply cap and a safety margin for the token estimate. */
const PROMPT_BUDGET_TOKENS = TOKENS_PER_MINUTE - EDITOR_MAX_REPLY_TOKENS - 800;
/** An editor whose fixed context leaves less than this for passages is skipped rather than fed scraps. */
const MIN_PASSAGE_TOKENS = 800;
const MAX_EDITS_PER_CALL = 6;
/** Longest provider-suggested wait honoured before one retry; the fleet's recovery pause is the same 65 s. */
const MAX_RATE_LIMIT_WAIT_MS = 65_000;
/** Wall-clock budget for the whole desk; editors not started by then are skipped. */
const EDITOR_BUDGET_MS = 6 * 60_000;
const WINDOW_MS = 60_000;
const REASON_MAX = 200;

/**
 * Prose fields the editors may change, in reading order. `*` is any array index. Links, sources, sector names and
 * calls, and the news items' own titles and summaries (feed text, not ours) are never offered.
 */
const PROSE_PATHS = Object.freeze({
  edition: ['title', 'summary', 'india.*', 'global.*', 'macro.*', 'news.*.analysis', 'view.thesis.*', 'view.sectors.*.reason', 'view.sectors.*.invalidation', 'view.risks.*', 'view.watch.*'],
  desk: ['title', 'call', 'recap.*', 'sectors.*.reason', 'ideas.*.title', 'ideas.*.thesis', 'ideas.*.invalidation', 'calendar.*.why', 'stories.*.why'],
});

/** Which passages each editor reads in a full edition (path prefixes). The daily brief is short: all of it. */
const EDITION_SCOPES = Object.freeze({
  fact: ['title', 'summary', 'india', 'global', 'macro', 'view.thesis'],
  consistency: ['title', 'summary', 'view'],
  style: ['news'],
});

const inScope = (prefixes) => (passage) => {
  const path = passage.path.join('.');
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}.`));
};
/** What would prove a call wrong: it argues against the call on purpose, and no market data can show it. */
const isInvalidation = (passage) => passage.path[passage.path.length - 1] === 'invalidation';
const scopeFor = (id) => (layout, passages) => (layout === 'desk' ? passages : passages.filter(inScope(EDITION_SCOPES[id])));

export const EDITORS = Object.freeze([
  {
    id: 'fact',
    name: 'Fact checker',
    brief: 'Check every figure, every direction (rose, fell, stronger, weaker) and every claim about whether a market is open or closed against MARKET DATA. Fix only what the data contradicts; do not polish wording.',
    context: ({ marketText, isPartial }) => `MARKET DATA (the only source of truth for figures${isPartial ? '; quotes these passages do not mention were left out, so a figure missing here is not an error' : ''}):\n${marketText || 'No data available.'}`,
    scope: scopeFor('fact'),
    readsData: true,
  },
  {
    id: 'consistency',
    name: 'Consistency editor',
    brief: "Make the text agree with the desk's house view and with itself: no passage may argue the opposite call, and no risk, idea or sector reason may contradict the headline or the summary. A risk or a watch item says what could go wrong: that is not a contradiction.",
    context: ({ board }) => `HOUSE VIEW:\n${boardToText(board)}`,
    scope: (layout, passages) => scopeFor('consistency')(layout, passages).filter((p) => !isInvalidation(p)),
  },
  {
    id: 'style',
    name: 'Copy editor',
    brief: 'Cut repeated sentences and filler, fix grammar and remove hype. Keep the cold, factual institutional tone. Never change a figure.',
    context: () => '',
    scope: scopeFor('style'),
  },
]);

function boardToText(board) {
  const consensus = board?.consensus;
  if (!consensus) return 'No house view was formed for this edition.';
  const takes = (board.takes || []).map((t) => `- ${t.persona}: ${t.stance}, conviction ${t.conviction}: ${(t.points || []).join('; ')}`);
  return [`House view: ${consensus.stance} (${consensus.agreement}, ${consensus.voters} analysts).`, ...takes].join('\n');
}

const matchesPattern = (pattern, path) => pattern.length === path.length && pattern.every((part, i) => part === '*' || part === String(path[i]));

function walkStrings(value, path, visit) {
  if (typeof value === 'string') return visit(path, value);
  if (Array.isArray(value)) return value.forEach((item, i) => walkStrings(item, [...path, i], visit));
  if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => walkStrings(item, [...path, key], visit));
}

/** The editable prose of a writer's object as [{ id: 'p1', path, text }], in reading order. */
export function collectPassages(content, layout) {
  const patterns = (PROSE_PATHS[layout] || []).map((p) => p.split('.'));
  const found = [];
  walkStrings(content, [], (path, text) => {
    const rank = patterns.findIndex((pattern) => matchesPattern(pattern, path));
    if (rank >= 0 && text.trim()) found.push({ rank, path, text });
  });
  // Stable sort keeps array order within a pattern; rank keeps the reading order across patterns.
  return found
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ path, text }, i) => ({ id: `p${i + 1}`, path, text }));
}

/** A conservative token estimate (English prose and figures run about 4 characters a token). */
export const estimateTokens = (text) => Math.ceil(String(text ?? '').length / 3.5);

/** Passages grouped so that each group's text fits `budgetTokens`; a passage is never split. */
export function chunkPassages(passages, { budgetTokens }) {
  const chunks = [];
  let current = [];
  let used = 0;
  for (const passage of passages) {
    const cost = estimateTokens(passage.text) + 4;
    if (current.length > 0 && used + cost > budgetTokens) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push(passage);
    used += cost;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Statements the code check (quote-check.js) found to disagree with a quote but could not correct itself. */
function findingsText(findings, passages) {
  const ids = new Set(passages.map((p) => p.id));
  const lines = findings.filter((f) => ids.has(f.passage)).map((f) => `- [${f.passage}] "${f.text}" but the data has ${f.data}`);
  return lines.length ? `LIKELY ERRORS (found by comparing the text with the data; correct each one unless it describes something else):\n${lines.join('\n')}` : '';
}

/** Prompt for one editor over one group of passages; the reply must be a small JSON object. */
export function editorPrompt(editor, { passages, marketText, board, edition, isPartial = false, findings = [] }) {
  return [
    `You are the ${editor.name} on an Indian markets research desk, checking the ${edition?.label || 'edition'} before it is published. ${editor.brief}`,
    editor.context({ marketText, board, isPartial }),
    `PASSAGES (edit only these; each starts with its id):\n${passages.map((p) => `[${p.id}] ${p.text}`).join('\n')}`,
    editor.readsData ? findingsText(findings, passages) : '',
    [
      'Rules:',
      `- Propose at most ${MAX_EDITS_PER_CALL} edits, only where the text is wrong or clearly weaker. Reply {"edits": []} when nothing needs fixing.`,
      '- "find" is copied exactly from one passage and appears in it only once; keep it short, a phrase or one sentence.',
      '- "replace" is the corrected wording. Use only figures that appear in the passages or the data. Add no new claims.',
      '- To delete a repeated sentence, set "find" to the whole sentence and "replace" to "". Never delete a point made only once, even one that argues against the view.',
      '- Never turn a statement into its opposite (above to below, rose to fell) unless the data given here shows it is wrong.',
      '- Never mention BlogsPro. No HTML or markdown.',
    ].join('\n'),
    'Reply with JSON only: {"edits": [{"passage": "p3", "find": "exact text", "replace": "new text", "reason": "under 15 words"}]}',
  ].filter(Boolean).join('\n\n');
}

/** Proposed edits from a reply, or a thrown error when the reply holds no edits list. */
export function parseEdits(reply) {
  const json = extractJson(reply);
  if (!json || !Array.isArray(json.edits)) throw new Error('reply had no JSON edits list');
  return json.edits.slice(0, MAX_EDITS_PER_CALL).map((e) => ({
    passage: String(e?.passage ?? '').trim(),
    find: String(e?.find ?? ''),
    replace: String(e?.replace ?? ''),
    reason: String(e?.reason ?? '').slice(0, REASON_MAX),
  }));
}

const countOccurrences = (text, find) => text.split(find).length - 1;
const WHOLE_SENTENCES = /^[A-Z0-9"'(].*[.!?]["')]?$/s;
const toNumber = (token) => Number(token.replace(/,/g, ''));
const figuresIn = (text) => (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map(toNumber);

/**
 * The chief editor's verdict on one proposed edit: { ok: true } or { ok: false, reason }. `passage` holds the
 * passage's current text; `sources` are the texts a new figure may come from (the data and the original prose).
 * `others` are the page's other passages, where a sentence must be repeated before this one may be deleted.
 * `mayTurn` lets an edit change a direction that `marketText` shows to be wrong (the fact checker only).
 */
export function checkEdit(edit, { passage, sources, others = [], marketText = '', mayTurn = false }) {
  const { find, replace } = edit;
  if (!find) return { ok: false, reason: 'empty find text' };
  const occurrences = countOccurrences(passage.text, find);
  if (occurrences === 0) return { ok: false, reason: 'find text not found in the passage' };
  if (occurrences > 1) return { ok: false, reason: 'find text appears more than once' };
  if (replace === find) return { ok: false, reason: 'no change' };
  const isWhole = WHOLE_SENTENCES.test(find.trim());
  if (replace.trim() === '' && !isWhole) return { ok: false, reason: 'may only delete whole sentences' };
  const loss = isWhole ? losesContent(edit, { text: passage.text, others, data: mayTurn ? marketText : '' }) : null;
  if (loss) return { ok: false, reason: loss };
  if (/[<>]/.test(replace)) return { ok: false, reason: 'markup in the replacement' };
  if (/blogspro/i.test(replace)) return { ok: false, reason: 'brand name in the replacement' };
  if (replace.length > find.length * 2 + 60) return { ok: false, reason: 'replacement is much longer than the original' };
  const known = new Set([...figuresIn(find), ...sources.flatMap(figuresIn)]);
  const invented = figuresIn(replace).find((n) => !known.has(n));
  if (invented !== undefined) return { ok: false, reason: `figure ${invented} is not in the data or the text` };
  if (reversesMeaning(edit, { data: mayTurn ? dataFor(marketText, [passage.text]) : null })) return { ok: false, reason: 'reverses the meaning' };
  return { ok: true };
}

const applyOne = (text, { find, replace }) => text.replace(find, () => replace).replace(/ {2,}/g, ' ').trim();

function setPath(target, path, value) {
  const parent = path.slice(0, -1).reduce((node, key) => node[key], target);
  parent[path[path.length - 1]] = value;
}

/** A copy of `content` with `edits` applied in order; `content` itself is never changed. */
export function applyEdits(content, passages, edits) {
  const texts = new Map(passages.map((p) => [p.id, p.text]));
  for (const edit of edits) texts.set(edit.passage, applyOne(texts.get(edit.passage), edit));
  const copy = structuredClone(content);
  for (const passage of passages) {
    const text = texts.get(passage.id);
    if (text !== passage.text) setPath(copy, passage.path, text);
  }
  return copy;
}

/**
 * Calls `review` one prompt at a time, paced to the per-minute token limit, with one retry after a rate limit.
 * Tokens are booked only for calls that returned: Groq rejects an over-limit request before spending any.
 */
function pacedReviewer({ review, sleep, now }) {
  const sent = [];
  const booked = () => {
    while (sent.length && now() - sent[0].at >= WINDOW_MS) sent.shift();
    return sent.reduce((sum, s) => sum + s.tokens, 0);
  };
  return async (prompt) => {
    const tokens = estimateTokens(prompt) + EDITOR_MAX_REPLY_TOKENS;
    if (sent.length && booked() + tokens > TOKENS_PER_MINUTE) await sleep(Math.max(0, sent[0].at + WINDOW_MS - now()));
    let reply;
    try {
      reply = await review(prompt);
    } catch (error) {
      const wait = Number(error?.retryAfterMs);
      if (!(wait > 0 && wait <= MAX_RATE_LIMIT_WAIT_MS)) throw error;
      await sleep(wait + 250);
      reply = await review(prompt);
    }
    sent.push({ at: now(), tokens });
    return reply;
  };
}

/**
 * One editor's calls, each { passages, marketText, isPartial } and within the prompt budget. When the full data leaves
 * too little room, each call gets the quotes its own passages mention, and passages that mention too many are split up.
 */
function planCalls(editor, passages, { marketText, board, edition, findings }) {
  const tokens = (args) => estimateTokens(editorPrompt(editor, { board, edition, findings, ...args }));
  const room = PROMPT_BUDGET_TOKENS - tokens({ passages: [], marketText }) - (editor.readsData ? estimateTokens(findingsText(findings, passages)) : 0);
  if (room >= MIN_PASSAGE_TOKENS) return chunkPassages(passages, { budgetTokens: room }).map((chunk) => ({ passages: chunk, marketText, isPartial: false }));
  if (!editor.readsData) return [];
  const fit = (group) => {
    const call = { passages: group, marketText: dataFor(marketText, group.map((p) => p.text)), isPartial: true };
    if (tokens(call) <= PROMPT_BUDGET_TOKENS) return [call];
    if (group.length === 1) return []; // reported as unchecked
    const half = Math.ceil(group.length / 2);
    return [...fit(group.slice(0, half)), ...fit(group.slice(half))];
  };
  return fit(passages);
}

/** Runs one editor over its passages; returns its report entry and the edits the chief editor accepted. */
async function runEditor(editor, { ask, layout, passages, texts, sources, marketText, board, edition, findings }) {
  const entry = { id: editor.id, name: editor.name, status: 'ok', calls: 0, proposed: 0, accepted: 0 };
  const mine = editor.scope(layout, passages);
  if (mine.length === 0) return { entry: { ...entry, status: 'skipped', error: 'no passages in scope' }, accepted: [], rejected: [] };
  const plan = planCalls(editor, mine, { marketText, board, edition, findings });
  if (plan.length === 0) return { entry: { ...entry, status: 'skipped', error: 'context too large for one call' }, accepted: [], rejected: [] };

  const accepted = [];
  const rejected = [];
  const unchecked = mine.length - plan.reduce((n, call) => n + call.passages.length, 0);
  for (const { passages: chunk, marketText: data, isPartial } of plan) {
    // Each chunk is shown as it stands after the earlier editors' edits.
    const current = chunk.map((p) => ({ ...p, text: texts.get(p.id) }));
    const byId = new Map(chunk.map((p) => [p.id, p]));
    entry.calls += 1;
    const edits = parseEdits(await ask(editorPrompt(editor, { passages: current, marketText: data, board, edition, isPartial, findings })));
    entry.proposed += edits.length;
    for (const edit of edits) {
      const target = byId.get(edit.passage);
      const others = [...texts].filter(([id]) => id !== edit.passage).map(([, text]) => text);
      const verdict = target
        ? checkEdit(edit, { passage: { id: edit.passage, text: texts.get(edit.passage) }, sources, others, marketText, mayTurn: Boolean(editor.readsData) && !isInvalidation(target) })
        : { ok: false, reason: 'passage was not given to this editor' };
      if (!verdict.ok) {
        rejected.push({ editor: editor.id, passage: edit.passage, find: edit.find.slice(0, REASON_MAX), reason: verdict.reason });
        continue;
      }
      texts.set(edit.passage, applyOne(texts.get(edit.passage), edit));
      accepted.push({ editor: editor.id, ...edit });
    }
  }
  return { entry: { ...entry, accepted: accepted.length, ...(unchecked > 0 ? { unchecked } : {}) }, accepted, rejected };
}

/**
 * Edits the writer's object. `layout` is 'edition' (the three daily editions and the weekly review) or 'desk'
 * (the daily brief). `review(prompt)` returns the model's reply; pass null to switch the desk off.
 * `findings` are mismatches for the fact checker to settle ([{ passage, text, data }], from quote-check.js).
 * Returns { content, report }: `content` is the original object when nothing was applied.
 */
export async function runEditorDesk({ review, layout, content, marketText = '', board = null, edition = null, findings = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  if (!review || !content) return { content, report: { status: 'off', applied: 0, editors: [], rejected: [], edits: [] } };
  const started = now();
  const passages = collectPassages(content, layout);
  const texts = new Map(passages.map((p) => [p.id, p.text]));
  const sources = [marketText, ...passages.map((p) => p.text)];
  const ask = pacedReviewer({ review, sleep, now });
  const editors = [];
  const edits = [];
  const rejected = [];

  for (const editor of EDITORS) {
    if (now() - started >= EDITOR_BUDGET_MS) {
      editors.push({ id: editor.id, name: editor.name, status: 'skipped', error: 'editor desk time budget spent' });
      continue;
    }
    try {
      const result = await runEditor(editor, { ask, layout, passages, texts, sources, marketText, board, edition, findings });
      editors.push(result.entry);
      edits.push(...result.accepted);
      rejected.push(...result.rejected);
    } catch (error) {
      console.warn(`⚠️ [Editor] ${editor.name} failed: ${error.message}`);
      editors.push({ id: editor.id, name: editor.name, status: 'failed', error: String(error.message).slice(0, REASON_MAX) });
    }
  }

  const report = { status: 'ok', model: EDITOR_MODEL, applied: edits.length, editors, rejected, edits };
  console.log(`✏️ [Editor] ${edits.length} edit(s) applied, ${rejected.length} rejected (${editors.map((e) => `${e.id}: ${e.status}`).join(', ')})`);
  if (edits.length === 0) return { content, report };
  return { content: applyEdits(content, passages, edits), report };
}

/**
 * The production reviewer: openai/gpt-oss-20b on GROQ_API_KEY_2, called directly rather than through the fleet.
 * Null (desk off) without that key or with EDITOR_DESK=off. ai-service.js is loaded on first use so importing the
 * edition code stays light. Errors carry `retryAfterMs` when Groq says how long to wait.
 */
export function groqReviewer(env = process.env) {
  const key = env?.GROQ_API_KEY_2;
  if (!key || String(env.EDITOR_DESK || '').toLowerCase() === 'off') return null;
  return async (prompt) => {
    const { generateGroqContent, parseRetryAfterMs } = await import('../ai-service.js');
    try {
      return await generateGroqContent(prompt, EDITOR_MODEL, { GROQ_API_KEY: key, responseFormat: 'json', maxCompletionTokens: EDITOR_MAX_REPLY_TOKENS });
    } catch (error) {
      const message = error?.message || String(error);
      throw Object.assign(new Error(message), { retryAfterMs: parseRetryAfterMs(message) });
    }
  };
}
