/**
 * NSE market internals from NSE's end-of-day archive files: breadth (advances and declines) and the delivery share of
 * traded value from the security-wise bhavcopy, FII and DII index-futures positioning from participant open interest,
 * and the Nifty put-call ratio from the F&O bhavcopy. Only nsearchives.nseindia.com is used: www.nseindia.com and its
 * live APIs refuse the VPS (403, or a redirect to another domain), the archive does not.
 * The files appear after the close, so the 08:00 and 16:00 editions see the previous session; every figure is labelled
 * with its session date. Each part is optional: a missing file leaves that part null, never a guessed number.
 */

import zlib from 'node:zlib';

const ARCHIVE = 'https://nsearchives.nseindia.com';
/** Headers nsearchives.nseindia.com accepts: its CDN resets connections from clients that do not look like a browser. */
export const ARCHIVE_REQUEST = Object.freeze({
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'text/csv,application/zip,*/*',
  },
});
const TIMEOUT_MS = 20000;
// Weekdays to look back for a published session: covers a long weekend plus the usual holiday clusters.
const MAX_LOOKBACK_WEEKDAYS = 6;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PARTICIPANTS = Object.freeze(['FII', 'DII']);

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const ddmmyyyy = (d) => `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}`;
const yyyymmdd = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;

const FILES = Object.freeze({
  cm: (d) => `${ARCHIVE}/products/content/sec_bhavdata_full_${ddmmyyyy(d)}.csv`,
  oi: (d) => `${ARCHIVE}/content/nsccl/fao_participant_oi_${ddmmyyyy(d)}.csv`,
  fo: (d) => `${ARCHIVE}/content/fo/BhavCopy_NSE_FO_0_0_0_${yyyymmdd(d)}_F_0000.csv.zip`,
});

const toNumber = (value) => {
  const n = Number(String(value ?? '').trim());
  return Number.isFinite(n) ? n : null;
};

/** Rows of a comma-separated file as objects keyed by its header row (cells trimmed). */
function csvRows(text, headerTest) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  const at = lines.findIndex(headerTest);
  if (at === -1) return [];
  const header = lines[at].split(',').map((h) => h.trim());
  return lines.slice(at + 1).map((line) => {
    const cells = line.split(',').map((c) => c.trim());
    return Object.fromEntries(header.map((h, i) => [h, cells[i]]));
  });
}

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

/** '30-Nov-2026' as '2026-11-30', or null. */
function parseBhavDate(value) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(value || '').trim());
  const month = m ? MONTHS.indexOf(m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()) : -1;
  return month === -1 ? null : `${m[3]}-${pad(month + 1)}-${pad(Number(m[1]))}`;
}

/**
 * Breadth and delivery for EQ-series stocks from the security-wise bhavcopy (`sec_bhavdata_full_DDMMYYYY.csv`).
 * Delivery is value-weighted: delivered quantity over traded quantity, each at the day's average price. Other series
 * are left out (BE stocks settle by delivery only and report "-"). Null when the text is not that file.
 */
export function parseCmBhavcopy(text) {
  const rows = csvRows(text, (l) => l.startsWith('SYMBOL') && l.includes('DELIV_QTY')).filter((r) => r.SERIES === 'EQ');
  if (rows.length === 0) return null;
  const totals = { advances: 0, declines: 0, unchanged: 0, delivered: 0, traded: 0 };
  for (const r of rows) {
    const [close, prev, avg] = [toNumber(r.CLOSE_PRICE), toNumber(r.PREV_CLOSE), toNumber(r.AVG_PRICE)];
    if (close !== null && prev !== null) {
      const key = close > prev ? 'advances' : close < prev ? 'declines' : 'unchanged';
      totals[key] += 1;
    }
    const [traded, delivered] = [toNumber(r.TTL_TRD_QNTY), toNumber(r.DELIV_QTY)];
    if (avg !== null && traded !== null && delivered !== null) {
      totals.traded += traded * avg;
      totals.delivered += delivered * avg;
    }
  }
  return {
    session: parseBhavDate(rows[0].DATE1),
    advances: totals.advances,
    declines: totals.declines,
    unchanged: totals.unchanged,
    deliveryPct: totals.traded > 0 ? (totals.delivered / totals.traded) * 100 : null,
  };
}

/** Index-futures long and short contracts for FII and DII from `fao_participant_oi_DDMMYYYY.csv`, or null. */
export function parseParticipantOi(text) {
  const rows = csvRows(text, (l) => l.startsWith('Client Type'));
  const found = Object.fromEntries(rows
    .filter((r) => PARTICIPANTS.includes(r['Client Type']))
    .map((r) => [r['Client Type'], { long: toNumber(r['Future Index Long']), short: toNumber(r['Future Index Short']) }])
    .filter(([, v]) => v.long !== null && v.short !== null));
  return Object.keys(found).length ? found : null;
}

const ratio = (puts, calls) => (calls > 0 ? Math.round((puts / calls) * 1000) / 1000 : null);

/** Nifty option put-call ratio by open interest from the F&O bhavcopy: nearest expiry and all expiries, or null. */
export function parseFoBhavcopy(text) {
  const options = csvRows(text, (l) => l.startsWith('TradDt'))
    .filter((r) => r.TckrSymb === 'NIFTY' && r.FinInstrmTp === 'IDO' && r.XpryDt);
  if (options.length === 0) return null;
  const expiry = options.map((r) => r.XpryDt).sort()[0];
  const oiOf = (rows, side) => rows.filter((r) => r.OptnTp === side).reduce((n, r) => n + (toNumber(r.OpnIntrst) || 0), 0);
  const near = options.filter((r) => r.XpryDt === expiry);
  return { expiry, near: ratio(oiOf(near, 'PE'), oiOf(near, 'CE')), all: ratio(oiOf(options, 'PE'), oiOf(options, 'CE')) };
}

/** The first file in a zip archive as text (deflated or stored), as NSE serves its F&O bhavcopy. */
export function readZipEntry(input) {
  const buf = Buffer.from(input);
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip archive');
  const [flags, method] = [buf.readUInt16LE(6), buf.readUInt16LE(8)];
  let size = buf.readUInt32LE(18);
  if (flags & 0x08) {
    // Sizes follow the data instead: take them from the central directory, found through the end record.
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    size = buf.readUInt32LE(buf.readUInt32LE(end + 16) + 20);
  }
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  const data = buf.subarray(start, start + size);
  if (method === 8) return zlib.inflateRawSync(data).toString('utf8');
  if (method === 0) return data.toString('utf8');
  throw new Error(`unsupported zip compression method ${method}`);
}

/** A GET from the archive: the response, or null for a missing file, an error status or a network failure. */
async function archiveGet(fetchImpl, url) {
  try {
    const res = await fetchImpl(url, { ...ARCHIVE_REQUEST, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res?.ok ? res : null;
  } catch {
    return null;
  }
}

async function fetchParsed(fetchImpl, url, parse) {
  const res = await archiveGet(fetchImpl, url);
  if (!res) return null;
  try {
    return parse(await res.text());
  } catch {
    return null;
  }
}

async function fetchPcr(fetchImpl, day) {
  const res = await archiveGet(fetchImpl, FILES.fo(day));
  if (!res) return null;
  try {
    return parseFoBhavcopy(readZipEntry(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

/** Weekdays from `from` backwards (UTC dates standing for IST calendar days). */
function weekdaysBack(from, count) {
  const days = [];
  for (let d = from; days.length < count; d = new Date(d.getTime() - DAY_MS)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d);
  }
  return days;
}

/** The latest weekday from `from` backwards whose bhavcopy is published: `{ day, cm }`, or null. */
async function findSession(fetchImpl, from) {
  for (const day of weekdaysBack(from, MAX_LOOKBACK_WEEKDAYS)) {
    const cm = await fetchParsed(fetchImpl, FILES.cm(day), parseCmBhavcopy);
    if (cm) return { day, cm };
  }
  return null;
}

/** FII and DII net index-futures positions, with the change since the previous session when that file loaded. */
function futuresPositions(current, previous) {
  if (!current) return null;
  return Object.fromEntries(Object.entries(current).map(([who, { long, short }]) => {
    const before = previous?.[who];
    const net = long - short;
    return [who, { long, short, net, change: before ? net - (before.long - before.short) : null }];
  }));
}

/**
 * NSE internals for the latest published session before `now` (IST) and the session before it, or null when no
 * session within the look-back is published. Parts that fail to load are null.
 */
export async function fetchNseInternals({ fetchImpl = fetch, now = new Date() } = {}) {
  const istToday = new Date(Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS);
  const latest = await findSession(fetchImpl, istToday);
  if (!latest) return null;
  const earlier = await findSession(fetchImpl, new Date(latest.day.getTime() - DAY_MS));
  const [oiNow, oiBefore, pcr] = await Promise.all([
    fetchParsed(fetchImpl, FILES.oi(latest.day), parseParticipantOi),
    earlier ? fetchParsed(fetchImpl, FILES.oi(earlier.day), parseParticipantOi) : null,
    fetchPcr(fetchImpl, latest.day),
  ]);
  const { cm } = latest;
  return {
    session: cm.session || isoDate(latest.day),
    previousSession: earlier ? earlier.cm.session || isoDate(earlier.day) : null,
    breadth: { advances: cm.advances, declines: cm.declines, unchanged: cm.unchanged },
    delivery: { pct: cm.deliveryPct, previousPct: earlier?.cm.deliveryPct ?? null },
    futures: futuresPositions(oiNow, oiBefore),
    pcr,
  };
}

const COUNT = new Intl.NumberFormat('en-IN');

/** '2026-11-30' as 'Mon 30 Nov 2026' (or 'Mon 30 Nov' without the year). */
function dayLabel(iso, { year = false } = {}) {
  const d = new Date(`${iso}T00:00:00Z`);
  const label = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return year ? `${label} ${d.getUTCFullYear()}` : label;
}

const sideOf = (net) => (net >= 0 ? 'long' : 'short');

/** How the net position moved, in words: writers read "net long position down 5,396" beside a net short as the short shrinking. */
function futuresChange({ net, change }, previousSession) {
  if (change === null || !previousSession) return '';
  const day = dayLabel(previousSession);
  if (change === 0) return `; unchanged since ${day}`;
  const before = net - change;
  if (sideOf(before) !== sideOf(net)) return `; it was net ${sideOf(before)} ${COUNT.format(Math.abs(before))} on ${day}`;
  const verb = Math.abs(net) > Math.abs(before) ? 'widened' : 'narrowed';
  return `; the net ${sideOf(net)} ${verb} by ${COUNT.format(Math.abs(change))} contracts from ${COUNT.format(Math.abs(before))} on ${day}`;
}

function futuresLine(who, f, previousSession) {
  const longShare = Math.round((f.long / (f.long + f.short)) * 100);
  return `- ${who} index futures: net ${sideOf(f.net)} ${COUNT.format(Math.abs(f.net))} contracts (long ${longShare}% of positions)${futuresChange(f, previousSession)}`;
}

/** True when the session was also the nearest option expiry: settlement then distorts delivery and open interest. */
const isExpirySession = (internals) => Boolean(internals.pcr?.expiry) && internals.pcr.expiry === internals.session;
const EXPIRY_NOTE = 'Expiry session: settlement and lapsed contracts distort delivery and open-interest changes, so they do not show conviction.';

/** The internals as a MARKET DATA block the writer may cite, or '' when there are none. */
export function internalsToText(internals) {
  if (!internals) return '';
  const { breadth, delivery, futures, pcr, previousSession } = internals;
  const lines = [];
  if (breadth) {
    const adRatio = breadth.declines > 0 ? ` (advance/decline ratio ${(breadth.advances / breadth.declines).toFixed(2)})` : '';
    lines.push(`- Advances ${COUNT.format(breadth.advances)}, declines ${COUNT.format(breadth.declines)}, unchanged ${COUNT.format(breadth.unchanged)}${adRatio}`);
  }
  if (delivery?.pct !== null && delivery?.pct !== undefined) {
    const before = delivery.previousPct !== null && previousSession ? ` (${delivery.previousPct.toFixed(2)}% on ${dayLabel(previousSession)})` : '';
    lines.push(`- Delivery ${delivery.pct.toFixed(2)}% of traded value${before}`);
  }
  for (const who of PARTICIPANTS) if (futures?.[who]) lines.push(futuresLine(who, futures[who], previousSession));
  if (isExpirySession(internals)) {
    lines.push(`- ${EXPIRY_NOTE}`);
  } else if (pcr?.near !== null && pcr?.near !== undefined) {
    const all = pcr.all !== null ? `, ${pcr.all.toFixed(2)} across all expiries` : '';
    lines.push(`- Nifty put-call ratio (open interest): ${pcr.near.toFixed(2)} for the ${dayLabel(pcr.expiry)} expiry${all}`);
  }
  if (lines.length === 0) return '';
  return `NSE market internals (end of day, session ${dayLabel(internals.session, { year: true })}):\n${lines.join('\n')}`;
}

const signedCount = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${COUNT.format(Math.abs(n))}`;

/** The internals as [label, value] rows for the page table (plain text: the template escapes it), or []. */
export function internalsRows(internals) {
  if (!internals) return [];
  const { breadth, delivery, futures, pcr, previousSession } = internals;
  const rows = [];
  if (breadth) {
    const adRatio = breadth.declines > 0 ? ` (ratio ${(breadth.advances / breadth.declines).toFixed(2)})` : '';
    rows.push(['Advances / declines', `${COUNT.format(breadth.advances)} / ${COUNT.format(breadth.declines)}${adRatio}`]);
  }
  if (delivery?.pct !== null && delivery?.pct !== undefined) {
    const before = delivery.previousPct !== null && previousSession ? ` (${delivery.previousPct.toFixed(2)}% on ${dayLabel(previousSession)})` : '';
    rows.push(['Delivery, share of traded value', `${delivery.pct.toFixed(2)}%${before}`]);
  }
  for (const who of PARTICIPANTS) {
    const f = futures?.[who];
    if (!f) continue;
    const change = f.change === null ? '' : `, ${signedCount(f.change)} on the session`;
    rows.push([`${who} index futures, net contracts`, `${signedCount(f.net)}${change}`]);
  }
  if (pcr?.near !== null && pcr?.near !== undefined) {
    rows.push(['Nifty put-call ratio (OI)', `${pcr.near.toFixed(2)} for ${dayLabel(pcr.expiry)} expiry${pcr.all !== null ? `, ${pcr.all.toFixed(2)} all expiries` : ''}`]);
  }
  if (rows.length > 0 && isExpirySession(internals)) rows.push(['Note', EXPIRY_NOTE]);
  return rows;
}

/** 'session Mon 30 Nov 2026', for the table caption. */
export const internalsSessionLabel = (internals) => (internals ? `session ${dayLabel(internals.session, { year: true })}` : '');
