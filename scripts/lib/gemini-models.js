/**
 * Gemini model selection from what the key can actually call.
 *
 * Hardcoded ids rot: Google retired gemini-3.1-flash-lite-preview on 25 May 2026 and the fleet kept asking for it.
 * The preference list below only says which models we would like, in order. Which of them exist for a given key is
 * read from Google's model list (GET /v1beta/models) and cached, so a retired id drops out on its own and a
 * successor listed under the same family is picked up without a code change.
 */
import { createHash } from 'node:crypto';

const MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const LIST_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RETIRED_TTL_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
/** A version suffix on the same model name (-001, -preview-05-20), not a different model such as -lite or -image. */
const VERSIONED = /^-(\d{3}|preview(-[\d-]+)?)$/;

/** Model families in the order we want to try them, newest first within a family. Matched as prefixes. */
export const GEMINI_PREFERENCE = Object.freeze([
    'gemini-3.5-flash',
    'gemini-2.5-flash',
    'gemini-3.1-flash-lite',
    'gemma-4-31b-it',
    'gemma-4-26b-a4b-it',
    'gemini-flash-latest',
    'gemini-2.5-pro',
    'gemini-3.1-pro-preview',
]);

const listCache = new Map();
const retired = new Map();

/** A short, non-reversible id for a key, so keys are never stored or logged. */
const keyId = (key) => createHash('sha256').update(String(key)).digest('hex').slice(0, 12);

/**
 * Whether the list endpoint may be called. Tests run offline, so discovery is off under the node test runner
 * unless a lister is injected; GEMINI_MODEL_DISCOVERY=off turns it off anywhere.
 */
const discoveryEnabled = (lister) =>
    process.env.GEMINI_MODEL_DISCOVERY !== 'off' && (lister || !process.env.NODE_TEST_CONTEXT);

/**
 * Ids of the models this key can call for text generation, or null when the list could not be read.
 * @param {string} key a Gemini API key
 * @param {{ lister?: Function, now?: number }} [options] injected for tests
 * @returns {Promise<string[]|null>}
 */
export async function listGenerateModels(key, { lister, now = Date.now() } = {}) {
    if (!key || !discoveryEnabled(lister)) return null;
    const id = keyId(key);
    const cached = listCache.get(id);
    if (cached && now - cached.at < CACHE_TTL_MS) return cached.ids;
    try {
        const raw = await (lister ? lister(key) : fetchModelList(key));
        const ids = raw
            .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
            .map((m) => String(m.name || '').replace(/^models\//, ''))
            .filter(Boolean);
        if (!ids.length) return null;
        listCache.set(id, { at: now, ids });
        return ids;
    } catch (err) {
        console.warn(`⚠️ [Gemini-Models] Could not list models (${err.message}); using the built-in order.`);
        return null;
    }
}

async function fetchModelList(key) {
    const res = await fetch(`${MODELS_URL}?pageSize=${PAGE_SIZE}`, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return Array.isArray(body.models) ? body.models : [];
}

/**
 * The preference list narrowed to models the key can call, in preference order. An id matches an available model
 * when it is equal or when the available id is the same name with a version suffix (for example -001 or -preview-05-20).
 * Models marked retired by a failed call are skipped. When the list is unknown the preference list is returned as is.
 * @param {string[]} preferred ids in the order we want to try them
 * @param {string[]|null} available ids from listGenerateModels, or null
 * @param {number} [now]
 * @returns {string[]}
 */
export function selectModels(preferred, available, now = Date.now()) {
    const alive = (id) => !(retired.get(id) > now);
    if (!available) return preferred.filter(alive);
    const chosen = [];
    for (const want of preferred) {
        const hit = available.find((id) => id === want) || available.find((id) => VERSIONED.test(id.slice(want.length)) && id.startsWith(want));
        if (hit && alive(hit) && !chosen.includes(hit)) chosen.push(hit);
    }
    return chosen;
}

/** Remember that a model answered "not found" so it is not tried again for a day. */
export function markRetired(model, now = Date.now()) {
    retired.set(model, now + RETIRED_TTL_MS);
}

/** Test hook: forget cached lists and retired models. */
export function resetGeminiModelState() {
    listCache.clear();
    retired.clear();
}

/**
 * The ordered models to try for this key: the caller's wanted model first, then the preference list, narrowed to
 * what the key can call. Never returns an empty list while the preference list has entries.
 * @param {string} key
 * @param {string|null} first a model the caller asked for
 * @param {{ lister?: Function, now?: number }} [options]
 * @returns {Promise<string[]>}
 */
export async function resolveGeminiModels(key, first = null, options = {}) {
    const available = await listGenerateModels(key, options);
    const wanted = first ? [first, ...GEMINI_PREFERENCE.filter((m) => m !== first)] : [...GEMINI_PREFERENCE];
    const picked = selectModels(wanted, available, options.now);
    return picked.length ? picked : [...GEMINI_PREFERENCE];
}
