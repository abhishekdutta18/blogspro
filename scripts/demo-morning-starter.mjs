/**
 * Renders the morning starter from live data into one HTML file, so the layout can be judged on real numbers
 * before the 08:00 IST run. Same builder as the edition (starter-page.js). Usage:
 *   node scripts/demo-morning-starter.mjs <out.html> [--write]
 * `--write` also runs the writer stage, which needs a model key (set on the pipeline host).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchHistories } from './lib/market-edition/market-data.js';
import { fetchGovernmentYields } from './lib/market-edition/government-yields.js';
import { fetchMonthlyYields } from './lib/market-edition/monthly-yields.js';
import { fetchAggregatorYields } from './lib/market-edition/aggregator-yields.js';
import { ROUNDUP_INSTRUMENTS } from './lib/market-edition/morning-roundup.js';
import { writeStarter } from './lib/market-edition/starter-writer.js';
import { roundupToText } from './lib/market-edition/starter-note.js';
import { fetchHeadlines } from './lib/market-edition/news-feed.js';
import { renderSitePage } from './lib/market-edition/site-page.js';
import { buildStarterPage, STARTER_PAGE_STYLES } from './lib/market-edition/starter-page.js';

const args = process.argv.slice(2);
const out = path.resolve(args.find((a) => !a.startsWith('--')) || 'morning-starter-demo.html');
const warn = (what) => (e) => console.warn(`${what} skipped: ${e.message}`);
const yahoo = ROUNDUP_INSTRUMENTS.filter((i) => !i.symbol.startsWith('GOV:'));
const histories = [
  ...(await fetchHistories({ instruments: yahoo, range: '2y' })),
  ...(await fetchGovernmentYields({ onError: warn('government yields') })),
];
const monthly = await fetchMonthlyYields({ onError: warn('monthly yields') });
const aggregator = await fetchAggregatorYields({ onError: warn('aggregator yields') });
const headlines = args.includes('--write') ? await fetchHeadlines().catch(() => []) : [];

const writeNote = args.includes('--write')
  ? async ({ groups, readings }) => {
    const { askAI } = await import('./lib/ai-service.js');
    return writeStarter({ askAI, env: process.env, dateLabel: 'the last close', dataText: roundupToText(groups), readings, headlines })
      .catch((e) => { console.warn(`writer stage failed: ${e.message}`); return null; });
  }
  : undefined;

const page = await buildStarterPage({ histories, monthly, aggregator, headlines, writeNote });
const html = renderSitePage({
  edition: { label: 'Morning starter' },
  title: 'Global markets at the last close',
  summary: 'Where each market closed, and how far it has moved over a day, a month and a year.',
  timeLabel: page.dateLabel,
  body: page.body,
  extraStyles: STARTER_PAGE_STYLES,
});
fs.writeFileSync(out, html);
console.log(`Wrote ${out} (${html.length} bytes), ${page.groups.flatMap((g) => g.rows).length} instruments, latest close ${page.dateLabel}`);
