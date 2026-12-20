/**
 * Official 10-year government yields (Bank of Canada, Bundesbank, Bank of England, Japan's Ministry of Finance):
 * each parser turns the publisher's own format into [{ t, close }] and drops anything it cannot read.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBankOfCanada, parseBundesbank, parseBankOfEngland, parseJapanMof, parseJapanMofCurrent, fetchGovernmentYields, GOVERNMENT_YIELDS,
} from '../scripts/lib/market-edition/government-yields.js';

const day = (s) => Date.parse(`${s}T00:00:00Z`);

test('Bank of Canada JSON becomes dated closes, skipping empty observations', () => {
  const json = { observations: [
    { d: '2026-12-16', 'BD.CDN.10YR.DQ.YLD': { v: '3.15' } },
    { d: '2026-12-17', 'BD.CDN.10YR.DQ.YLD': {} },
    { d: '2026-12-18', 'BD.CDN.10YR.DQ.YLD': { v: '3.20' } },
  ] };
  assert.deepEqual(parseBankOfCanada(json), [{ t: day('2026-12-16'), close: 3.15 }, { t: day('2026-12-18'), close: 3.2 }]);
});

test('Bundesbank CSV reads decimal commas and ignores header and comment lines', () => {
  const csv = '"";BBSIS.X;BBSIS.X_FLAGS\n"";Zinsstruktur;\nDezimalstellen;2;\n2026-12-16;3,17;\n2026-12-17;3,21;\n2026-12-18;.;\n';
  assert.deepEqual(parseBundesbank(csv), [{ t: day('2026-12-16'), close: 3.17 }, { t: day('2026-12-17'), close: 3.21 }]);
});

test('Bank of England CSV reads "DD Mon YYYY" dates', () => {
  const csv = 'DATE,IUDMNPY\n14 Dec 2026,4.9753\n15 Dec 2026,4.9374\n';
  assert.deepEqual(parseBankOfEngland(csv), [{ t: day('2026-12-14'), close: 4.9753 }, { t: day('2026-12-15'), close: 4.9374 }]);
});

test('Japan MOF CSV picks the 10Y column by header and skips rows without it', () => {
  const csv = 'Interest Rate,,,,(Unit : %)\nDate,1Y,5Y,10Y,20Y\n1974/9/24,10.3,8.3,-,-\n2026/12/1,1.678,2.117,2.724,3.625\n2026/12/2,1.701,2.2,2.8,3.7\n';
  assert.deepEqual(parseJapanMof(csv), [{ t: day('2026-12-01'), close: 2.724 }, { t: day('2026-12-02'), close: 2.8 }]);
});

test('fetchGovernmentYields returns one history per country that answered, and omits failures', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('bankofcanada')) return { ok: true, json: async () => ({ observations: [{ d: '2026-12-15', 'BD.CDN.10YR.DQ.YLD': { v: '3.0' } }, { d: '2026-12-16', 'BD.CDN.10YR.DQ.YLD': { v: '3.1' } }] }) };
    return { ok: false, status: 503 };
  };
  const histories = await fetchGovernmentYields({ fetchImpl, now: day('2026-12-18') });
  assert.deepEqual(histories.map((h) => h.symbol), ['GOV:CA']);
  assert.ok(GOVERNMENT_YIELDS.every((g) => g.symbol.startsWith('GOV:')));
});

test('Japan MOF current-month file reads Reiwa dates and the 10年 column', () => {
  const csv = '\u57fa\u6e96\u65e5,1\u5e74,5\u5e74,10\u5e74\nR8.12.1,1.678,2.117,2.724\nR8.12.2,1.701,2.2,2.8\n';
  assert.deepEqual(parseJapanMofCurrent(csv), [{ t: day('2026-12-01'), close: 2.724 }, { t: day('2026-12-02'), close: 2.8 }]);
});
