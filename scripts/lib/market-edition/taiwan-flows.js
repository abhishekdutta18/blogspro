/**
 * Foreign investors' net share purchases in Taiwan, from the Taiwan Stock Exchange's daily "Trading Value of Foreign &
 * Other Investors" (BFI82U). It comes out after the close, so the 08:00 IST brief sees the previous session and says so.
 * Optional: any failure gives null and the edition goes on without it.
 */
import { dayLabel } from './exchange-calendar.js';

export const TWSE_FLOWS_URL = 'https://www.twse.com.tw/rwd/en/fund/BFI82U?response=json';
const TIMEOUT_MS = 10_000;
const MAX_AGE_DAYS = 14; // covers the Lunar New Year closure
const DAY_MS = 86_400_000;
const FOREIGN_ROW = /^Foreign Investors/;
const BILLION = 1e9;

/** { date: 'YYYY-MM-DD', net } in TWD from the exchange's JSON, or null when it is not the expected table. */
export function parseTaiwanFlows(json) {
  const day = /^(\d{4})(\d{2})(\d{2})$/.exec(String(json?.date ?? ''));
  const column = Array.isArray(json?.fields) ? json.fields.indexOf('Difference') : -1;
  const row = Array.isArray(json?.data) ? json.data.find((r) => Array.isArray(r) && FOREIGN_ROW.test(String(r[0]))) : null;
  if (json?.stat !== 'OK' || !day || column < 0 || !row) return null;
  const cell = String(row[column] ?? '').replace(/,/g, '').trim();
  return /^-?\d+$/.test(cell) ? { date: `${day[1]}-${day[2]}-${day[3]}`, net: Number(cell) } : null;
}

export async function fetchTaiwanFlows({ fetchImpl = fetch, now = Date.now() } = {}) {
  try {
    const res = await fetchImpl(TWSE_FLOWS_URL, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const flows = parseTaiwanFlows(await res.json());
    if (!flows) throw new Error('unexpected response');
    if (now - Date.parse(`${flows.date}T00:00:00Z`) > MAX_AGE_DAYS * DAY_MS) throw new Error(`latest figures are from ${flows.date}`);
    return flows;
  } catch (error) {
    console.warn(`⚠️ [Edition] Taiwan foreign flows unavailable: ${error.message}`);
    return null;
  }
}

/** "Taiwan: foreign investors net bought TWD 22.44 billion of shares in the Tue 29 Dec session (TWSE)." */
export function taiwanFlowsNote(flows) {
  if (!flows) return null;
  const verb = flows.net < 0 ? 'sold' : 'bought';
  return `Taiwan: foreign investors net ${verb} TWD ${(Math.abs(flows.net) / BILLION).toFixed(2)} billion of shares in the ${dayLabel(flows.date)} session (TWSE).`;
}
