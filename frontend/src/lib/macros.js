/**
 * Homepage macro comparison data — reads /data/macros.json, published daily on the server by
 * scripts/publish-home-macros.js from the OECD, IMF, World Bank, BIS and four national statistics offices. The file comes over the network, so every
 * field is validated here and rendered with textContent only; source links must be https on those providers.
 * A figure the sources lack arrives as null with a reason and is shown as a dash.
 */
import { loadOnce } from './insights.js';

const MACROS_URL = '/data/macros.json';
const TEXT_MAX = 160;
const MAX_ABS_VALUE = 1000;
const PERIOD = /^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const COUNTRY_CODE = /^[A-Z]{2}$/;
const SOURCE_LINK = /^https:\/\/(data\.worldbank\.org|www\.imf\.org|data\.bis\.org|data-explorer\.oecd\.org)\//;
// The page's column order; indicators the file adds beyond these are ignored until the page knows them.
const COLUMNS = Object.freeze(['gdpGrowth', 'inflation', 'unemployment', 'policyRate', 'currentAccount', 'debt']);
const SOURCE_SHORT = Object.freeze({
  'World Bank': 'WB', IMF: 'IMF', BIS: 'BIS', OECD: 'OECD', NBS: 'NBS', MoSPI: 'MoSPI', IBGE: 'IBGE', 'Statistics Bureau of Japan': 'SBJ',
});
const TWO_DECIMALS = Object.freeze(['policyRate']);
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

const text = (value, max) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : null);

function toCell(raw) {
  const source = text(raw?.source, 40);
  if (!source) return null;
  if (raw.value === null) return { value: null, period: null, source, note: null, reason: text(raw.reason, TEXT_MAX) ?? 'No figure available' };
  const period = typeof raw.period === 'string' && PERIOD.test(raw.period) ? raw.period : null;
  const ok = typeof raw.value === 'number' && Number.isFinite(raw.value) && Math.abs(raw.value) < MAX_ABS_VALUE;
  return ok && period ? { value: raw.value, period, source, note: text(raw.note, TEXT_MAX), reason: null } : null;
}

function toIndicator(key, raw) {
  const label = text(raw?.label, 60);
  const source = text(raw?.source, 40);
  // 'latest': several sources of different frequencies; each figure's period says how recent it is.
  const frequency = ['annual', 'current', 'latest'].includes(raw?.frequency) ? raw.frequency : null;
  if (!label || !source || !frequency) return null;
  return { key, label, unit: text(raw.unit, 30) ?? '', frequency, source, sourceUrl: SOURCE_LINK.test(raw.sourceUrl ?? '') ? raw.sourceUrl : null };
}

/** { generatedAt, indicators, countries: [{ code, name, cells }] } or null when nothing usable. */
export function parseMacros(raw) {
  if (!raw || typeof raw !== 'object' || !raw.indicators || !raw.countries) return null;
  const indicators = COLUMNS.map((key) => toIndicator(key, raw.indicators[key])).filter(Boolean);
  const countries = Object.entries(raw.countries)
    .filter(([code, c]) => COUNTRY_CODE.test(code) && text(c?.name, 40))
    .map(([code, c]) => ({ code, name: c.name, cells: Object.fromEntries(indicators.map((i) => [i.key, toCell(c[i.key])])) }));
  const generatedAt = Number.isFinite(raw.generatedAt) && raw.generatedAt > 0 ? raw.generatedAt : null;
  return indicators.length && countries.length ? { generatedAt, indicators, countries } : null;
}

/** "2.2%", with a real minus sign; policy rates keep two decimals. */
export function formatValue(value, key) {
  const digits = TWO_DECIMALS.includes(key) ? 2 : 1;
  const rounded = Math.abs(value).toFixed(digits);
  return `${value < 0 && Number(rounded) !== 0 ? '−' : ''}${rounded}%`;
}

/** "2025", "Q3 2026", "Sep 2026" or "10 Dec 2026" from the file's year, quarter, month or day periods. */
export function formatPeriod(period) {
  const [year, month, day] = period.split('-');
  if (month?.startsWith('Q')) return `${month} ${year}`;
  if (!month) return year;
  const name = MONTHS[Number(month) - 1];
  return day ? `${Number(day)} ${name} ${year}` : `${name} ${year}`;
}

export const shortSource = (source) => SOURCE_SHORT[source] ?? source;

/** Table rows: one per country, one cell per indicator column. A gap is a dash with its reason as `meta`. */
export function macroRows(data) {
  return data.countries.map((country) => ({
    code: country.code,
    name: country.name,
    cells: data.indicators.map(({ key }) => {
      const cell = country.cells[key];
      if (!cell) return { key, text: '—', meta: 'Not available', note: null, missing: true };
      if (cell.value === null) return { key, text: '—', meta: cell.reason, note: null, missing: true };
      return { key, text: formatValue(cell.value, key), meta: `${formatPeriod(cell.period)} · ${shortSource(cell.source)}`, note: cell.note, missing: false };
    }),
  }));
}

export const loadMacros = () => loadOnce(MACROS_URL, parseMacros);
