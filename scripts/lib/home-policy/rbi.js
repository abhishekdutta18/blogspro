/**
 * Reserve Bank of India data for the homepage Policy section:
 *   - policy rates and the USD/INR rate from the "Current Rates" box on https://www.rbi.org.in/
 *   - the rest of that box (parseRbiReference): FBIL reference rates, lending and deposit rates, call money
 *   - recent press releases from https://rbi.org.in/pressreleases_rss.xml, minus daily operations notices
 * Both are external pages, so values are range-checked and links must point back to rbi.org.in.
 */

// The homepage labels, in display order. Matching is on the page's visible text.
const RATES = Object.freeze([
  { key: 'repo', match: 'Policy Repo Rate', label: 'Policy repo rate' },
  { key: 'sdf', match: 'Standing Deposit Facility Rate', label: 'Standing deposit facility' },
  { key: 'msf', match: 'Marginal Standing Facility Rate', label: 'Marginal standing facility' },
  { key: 'bank', match: 'Bank Rate', label: 'Bank rate' },
  { key: 'reverseRepo', match: 'Fixed Reverse Repo Rate', label: 'Fixed reverse repo rate' },
  { key: 'crr', match: 'CRR', label: 'Cash reserve ratio' },
  { key: 'slr', match: 'SLR', label: 'Statutory liquidity ratio' },
]);
const MAX_RATE = 30; // percent; anything above is a parse error, not a policy rate
const MAX_RELEASES = 5;
const TITLE_MAX = 160;
// Daily liquidity and auction notices outnumber everything else in the feed and say nothing about policy.
const ROUTINE = /money market operations|\bauction\b|treasury bills?|reserve money|lending and deposit rates|weekly statistical|\bVRR\b|\bVRRR\b|cut-off/i;
const RBI_LINK = /^https?:\/\/(?:www\.)?rbi\.org\.in\//i;
const IST_OFFSET = '+0530'; // the feed's pubDate has no zone; RBI publishes in IST

const ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" });

function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });
}

/** Visible text of an HTML page: no scripts or styles, tags as spaces, whitespace collapsed. */
export function htmlToText(html) {
  const withoutCode = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  return decodeEntities(withoutCode.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function readRate(text, { key, match, label }) {
  const found = text.match(new RegExp(`(?:^| )${escapeRegExp(match)} : (\\d{1,2}(?:\\.\\d{1,4})?) ?%`));
  const value = found ? Number(found[1]) : NaN;
  return value > 0 && value <= MAX_RATE ? { key, label, value } : null;
}

/** { rates: [{ key, label, value }], usdInr } from the RBI homepage, or null without a usable repo rate. */
export function parseRbiRates(html) {
  const text = htmlToText(html);
  const rates = RATES.map((rate) => readRate(text, rate)).filter(Boolean);
  if (!rates.some((r) => r.key === 'repo')) return null;
  const usd = Number(text.match(/INR \/ 1 USD : (\d{2,3}\.\d{1,4})/)?.[1]);
  return { rates, usdInr: Number.isFinite(usd) ? usd : null };
}

// FBIL reference rates as the box lists them ("INR / 100 JPY : 57.8600"); RUB carries a "*" for its later time.
const FX_LABELS = Object.freeze({
  USD: 'US dollar', GBP: 'Pound sterling', EUR: 'Euro', JPY: 'Japanese yen', AED: 'UAE dirham', IDR: 'Indonesian rupiah', RUB: 'Russian rouble',
});
const FX = /INR \/ (1|100|10000) ([A-Z]{3})\*? : (\d{1,4}\.\d{1,4})/g;
const MAX_FX = 1000; // rupees per quoted unit
const FX_AS_ON = /As at [\d.]+ ?[ap]m of ([A-Z][a-z]+) (\d{1,2}), (\d{4})/;
const LENDING = Object.freeze([
  { key: 'baseRate', match: 'Base Rate', label: 'Base rate' },
  { key: 'mclr', match: 'MCLR (Overnight)', label: 'MCLR (overnight)' },
  { key: 'savings', match: 'Savings Deposit Rate', label: 'Savings deposit rate' },
  { key: 'termDeposit', match: 'Term Deposit Rate > 1 Year', label: 'Term deposit rate, over 1 year' },
]);
const PCT = '(\\d{1,2}(?:\\.\\d{1,4})?) ?%';

const GSEC = /(\d{1,2}\.\d{2})% GS (\d{4}) : (\d{1,2}\.\d{1,4}) ?%/g;
const TBILL = /(91|182|364) day T-bills : (\d{1,2}\.\d{1,4}) ?%/g;
const AS_ON = /as on ([A-Z][a-z]+) (\d{1,2}), (\d{4})/;
const MONTH_NAMES = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);

const plausible = (value) => (value > 0 && value <= MAX_RATE ? value : null);

// The page has other "as on <date>" notes (money market operations); the quote date follows the T-bill lines.
function asOnDate(text) {
  const after = text.indexOf('T-bills');
  const [, monthName, day, year] = (after < 0 ? '' : text.slice(after)).match(AS_ON) ?? [];
  const month = MONTH_NAMES.indexOf(monthName);
  return month < 0 ? null : Date.UTC(Number(year), month, Number(day));
}

/**
 * Government securities market box on the RBI homepage:
 * { gsecs: [{ label, maturity, value }], tbills: [{ label, value }], asOn (UTC ms of the quoted date) }, or null.
 * Yields are as RBI quotes them (benchmark G-Secs, and T-bill cut-offs at the last auction).
 */
export function parseRbiMarkets(html) {
  const text = htmlToText(html);
  const gsecs = [...text.matchAll(GSEC)]
    .map(([, coupon, year, value]) => ({ label: `${coupon}% GS ${year}`, maturity: Number(year), value: plausible(Number(value)) }))
    .filter((g) => g.value !== null);
  const tbills = [...text.matchAll(TBILL)]
    .map(([, days, value]) => ({ label: `${days}-day T-bill`, value: plausible(Number(value)) }))
    .filter((t) => t.value !== null);
  if (gsecs.length === 0 && tbills.length === 0) return null;
  return { gsecs, tbills, asOn: asOnDate(text) };
}

/** UTC ms of "Month DD, YYYY" captured as [monthName, day, year], or null. */
function dateOf([monthName, day, year] = []) {
  const month = MONTH_NAMES.indexOf(monthName);
  return month < 0 ? null : Date.UTC(Number(year), month, Number(day));
}

/** { low, high } for "a% - b%" or a single "a%" after `label :`, when plausible and in order; else null. */
function readRange(text, label) {
  const found = text.match(new RegExp(`(?:^| )${escapeRegExp(label)} : ${PCT}(?: - ${PCT})?`));
  if (!found) return null;
  const low = plausible(Number(found[1]));
  const high = found[2] === undefined ? low : plausible(Number(found[2]));
  return low !== null && high !== null && low <= high ? { low, high } : null;
}

function readFx(text) {
  const rates = [...text.matchAll(FX)]
    .map(([, per, currency, value]) => ({ currency, label: FX_LABELS[currency], per: Number(per), value: Number(value) }))
    .filter((r) => r.label && r.value > 0 && r.value < MAX_FX);
  return rates.length ? { rates, asOn: dateOf(text.match(FX_AS_ON)?.slice(1)) } : null;
}

function readCallMoney(text) {
  const range = readRange(text, 'Money Market Call Rates');
  if (!range) return null;
  const after = text.slice(text.indexOf('Money Market Call Rates'));
  return { ...range, asOn: dateOf(after.match(AS_ON)?.slice(1)) };
}

/**
 * The rest of the RBI "Current Rates" box: { fx: { rates: [{ currency, label, per, value }], asOn } | null,
 * lending: [{ key, label, low, high }], callMoney: { low, high, asOn } | null } (a single rate has low = high),
 * or null when none of it is on the page.
 */
export function parseRbiReference(html) {
  const text = htmlToText(html);
  const fx = readFx(text);
  const lending = LENDING.map(({ key, match, label }) => {
    const range = readRange(text, match);
    return range && { key, label, ...range };
  }).filter(Boolean);
  const callMoney = readCallMoney(text);
  return fx || lending.length || callMoney ? { fx, lending, callMoney } : null;
}

function tag(item, name) {
  const raw = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
  return decodeEntities(raw.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')).replace(/\s+/g, ' ').trim();
}

function toRelease(item) {
  const title = tag(item, 'title').slice(0, TITLE_MAX);
  const link = tag(item, 'link');
  const time = Date.parse(`${tag(item, 'pubDate')} ${IST_OFFSET}`);
  if (!title || ROUTINE.test(title) || !RBI_LINK.test(link) || !Number.isFinite(time)) return null;
  return { title, href: link.replace(/^http:/i, 'https:'), time };
}

/** The newest non-routine press releases from the RBI RSS feed: [{ title, href, time }]. */
export function parseRbiReleases(xml) {
  const items = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
  return items.map(toRelease).filter(Boolean).sort((a, b) => b.time - a.time).slice(0, MAX_RELEASES);
}
