/**
 * The six indicators on the homepage macro comparison and the sources each is fetched from, in priority order.
 * The OECD, IMF and World Bank answer for all ten countries in one request each, a national office for its own
 * country. Per country the figure with the latest period wins (lib/home-macros/combine.js), and the published
 * figure names the one source it came from:
 *   Real GDP growth     OECD quarterly (y/y)  -> IMF DataMapper yearly -> World Bank WDI yearly
 *   CPI inflation       Japan's Statistics Bureau (JP) -> OECD monthly (y/y) -> IMF yearly -> World Bank yearly
 *   Unemployment rate   NBS (CN), MoSPI (IN), IBGE (BR) -> OECD monthly -> IMF yearly -> World Bank yearly
 * The national offices (lib/home-macros/national.js) each cover one country the OECD lacks or carries late.
 *   Policy rate         BIS (latest recorded rate and its date; the ECB's for DE/FR/IT)
 *   Current account     IMF yearly            -> World Bank yearly
 *   Government debt     IMF yearly (complete for all ten, unlike the World Bank series)
 * IMF figures are for years before the current one only, so a WEO projection is never shown as a figure.
 */
import { COUNTRIES } from './countries.js';
import { worldBankUrl, parseWorldBank } from './worldbank.js';
import { imfUrl, parseImf } from './imf.js';
import { bisUrls, parseBisPolicy } from './bis.js';
import { oecdUrl, parseOecd } from './oecd.js';
import { nbsUrl, parseNbs, loadMospi, SIDRA_URL, parseSidra, estatUrl, parseEstat } from './national.js';
import { HISTORY_POINTS } from './series.js';

const YEARS_FETCHED = HISTORY_POINTS + 2;

const worldBank = (code) => Object.freeze({
  source: 'World Bank', frequency: 'annual', code,
  load: async ({ fetchJson, year }) =>
    parseWorldBank(await fetchJson(worldBankUrl(code, COUNTRIES, { fromYear: year - YEARS_FETCHED, toYear: year })), COUNTRIES),
});

const imf = (code) => Object.freeze({
  source: 'IMF', frequency: 'annual', code,
  load: async ({ fetchJson, year }) => parseImf(await fetchJson(imfUrl(code)), code, COUNTRIES, { currentYear: year }),
});

const oecd = (frequency, flow, key, options) => Object.freeze({
  source: 'OECD', frequency, code: flow.split(',')[1],
  load: async ({ fetchJson }) => parseOecd(await fetchJson(oecdUrl(flow, key, COUNTRIES)), COUNTRIES, options),
});

// One national statistics office, for one country (national.js).
const national = (source, frequency, code, load) => Object.freeze({ source, frequency, code, load });
const nbs = national('NBS', 'monthly', 'A0E0101', async ({ fetchJson, now }) => parseNbs(await fetchJson(nbsUrl(now))));
const mospi = national('MoSPI', 'monthly', 'PLFS', async ({ fetchJson, year }) => loadMospi(fetchJson, year));
const ibge = national('IBGE', 'monthly', 'SIDRA 6381', async ({ fetchJson }) => parseSidra(await fetchJson(SIDRA_URL)));
const estat = national('Statistics Bureau of Japan', 'monthly', 'e-Stat CPI', async ({ fetchJson, now }) => parseEstat(await fetchJson(estatUrl(now))));

const bis = Object.freeze({
  source: 'BIS', frequency: 'current', code: 'WS_CBPOL',
  load: async ({ fetchText }) => {
    const urls = bisUrls(COUNTRIES);
    const [latest, history] = [await fetchText(urls.latest), await fetchText(urls.history)];
    return parseBisPolicy(latest, history, COUNTRIES);
  },
});

const NATIONAL = new Set(['NBS', 'MoSPI', 'IBGE', 'Statistics Bureau of Japan']);

const indicator = (key, label, unit, sourceUrl, sources) => Object.freeze({
  key, label, unit, sourceUrl, sources: Object.freeze(sources),
  // Several sources of different frequencies: each figure's period says how recent it is.
  frequency: sources.length > 1 ? 'latest' : sources[0].frequency,
  source: sources.filter((s) => !NATIONAL.has(s.source)).map((s) => s.source).join(', ') || sources[0].source,
  // The first source that covers every country: a national office covers only its own.
  code: (sources.find((s) => !NATIONAL.has(s.source)) ?? sources[0]).code,
});

export const INDICATORS = Object.freeze([
  indicator('gdpGrowth', 'Real GDP growth', '% y/y', 'https://data-explorer.oecd.org/', [
    oecd('quarterly', 'OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_G20,', (areas) => `Q..${areas}.S1..B1GQ......GY.`),
    imf('NGDP_RPCH'),
    worldBank('NY.GDP.MKTP.KD.ZG'),
  ]),
  indicator('inflation', 'CPI inflation', '% y/y', 'https://data-explorer.oecd.org/', [
    estat,
    oecd('monthly', 'OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0', (areas) => `${areas}.M..CPI.PA._T.N.GY`, { prefer: { METHODOLOGY: 'N' } }),
    imf('PCPIPCH'),
    worldBank('FP.CPI.TOTL.ZG'),
  ]),
  indicator('unemployment', 'Unemployment rate', '% of labour force', 'https://data-explorer.oecd.org/', [
    nbs,
    mospi,
    ibge,
    oecd('monthly', 'OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,1.0', (areas) => `${areas}.UNE_LF_M.PT_LF_SUB._Z.Y._T.Y_GE15._Z.M`),
    imf('LUR'),
    worldBank('SL.UEM.TOTL.ZS'),
  ]),
  indicator('policyRate', 'Policy interest rate', '%', 'https://data.bis.org/topics/CBPOL', [bis]),
  indicator('currentAccount', 'Current account balance', '% of GDP', 'https://www.imf.org/external/datamapper/BCA_NGDPD', [
    imf('BCA_NGDPD'),
    worldBank('BN.CAB.XOKA.GD.ZS'),
  ]),
  indicator('debt', 'Government gross debt', '% of GDP', 'https://www.imf.org/external/datamapper/GGXWDG_NGDP', [imf('GGXWDG_NGDP')]),
]);
