/**
 * The six indicators on the homepage macro comparison and how each is fetched. Every indicator has exactly
 * one source, so a figure's `source` says where it came from without cross-source blending:
 *   World Bank WDI  real GDP growth, CPI inflation, unemployment, current account (yearly, latest published year)
 *   IMF DataMapper  general government gross debt (yearly; complete for all ten, unlike the World Bank series)
 *   BIS             central bank policy rate (latest recorded rate and its date; the ECB's for DE/FR/IT)
 */
import { COUNTRIES } from './countries.js';
import { worldBankUrl, parseWorldBank } from './worldbank.js';
import { imfUrl, parseImf } from './imf.js';
import { bisUrls, parseBisPolicy } from './bis.js';
import { HISTORY_POINTS } from './series.js';

const WORLD_BANK = 'World Bank';
const YEARS_FETCHED = HISTORY_POINTS + 2;

const worldBank = (key, label, code, unit) => Object.freeze({
  key, label, unit, frequency: 'annual', source: WORLD_BANK, code, sourceUrl: `https://data.worldbank.org/indicator/${code}`,
  load: async ({ fetchJson, year }) =>
    parseWorldBank(await fetchJson(worldBankUrl(code, COUNTRIES, { fromYear: year - YEARS_FETCHED, toYear: year })), COUNTRIES),
});

export const INDICATORS = Object.freeze([
  worldBank('gdpGrowth', 'Real GDP growth', 'NY.GDP.MKTP.KD.ZG', '% y/y'),
  worldBank('inflation', 'CPI inflation', 'FP.CPI.TOTL.ZG', '% y/y'),
  worldBank('unemployment', 'Unemployment rate', 'SL.UEM.TOTL.ZS', '% of labour force'),
  Object.freeze({
    key: 'policyRate', label: 'Policy interest rate', unit: '%', frequency: 'current', source: 'BIS', code: 'WS_CBPOL',
    sourceUrl: 'https://data.bis.org/topics/CBPOL',
    load: async ({ fetchText }) => {
      const urls = bisUrls(COUNTRIES);
      const [latest, history] = [await fetchText(urls.latest), await fetchText(urls.history)];
      return parseBisPolicy(latest, history, COUNTRIES);
    },
  }),
  worldBank('currentAccount', 'Current account balance', 'BN.CAB.XOKA.GD.ZS', '% of GDP'),
  Object.freeze({
    key: 'debt', label: 'Government gross debt', unit: '% of GDP', frequency: 'annual', source: 'IMF', code: 'GGXWDG_NGDP',
    sourceUrl: 'https://www.imf.org/external/datamapper/GGXWDG_NGDP',
    load: async ({ fetchJson, year }) => parseImf(await fetchJson(imfUrl('GGXWDG_NGDP')), 'GGXWDG_NGDP', COUNTRIES, { currentYear: year }),
  }),
]);
