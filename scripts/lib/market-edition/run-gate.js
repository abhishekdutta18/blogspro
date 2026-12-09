/**
 * Whether the daily strategy report should run now (scripts/nse-trading-day.mjs is the systemd ExecCondition):
 *   1. weekends and the NSE holiday list skip the run;
 *   2. from 09:45 IST (the 12:00 run) a live Nifty quote must show a trade today, catching unscheduled closures;
 *   3. at the pre-open run, an alert goes out when a dated calendar list is about to run out.
 * Every check fails open: an error never stops a report.
 */
import { istDate, tradingDay } from './market-holidays.js';
import { fetchQuotes } from './market-data.js';
import { staleEventLists } from './event-calendar.js';

const LIVE_CHECK_FROM_MINUTE = 9 * 60 + 45; // 30 minutes after the 09:15 open
const NIFTY = Object.freeze({ symbol: '^NSEI', name: 'Nifty 50' });
const IST_CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const istMinute = (now) => {
  const [h, m] = IST_CLOCK.format(now).split(':').map(Number);
  return h * 60 + m;
};

/** null when the Nifty traded today (or the check could not tell), else the reason to skip. */
async function closedToday(now, fetchImpl) {
  const [quote] = await fetchQuotes([NIFTY], { fetchImpl });
  if (!quote?.ok || !quote.asOf) return { skip: null, line: 'Nifty live check unavailable; running.' };
  const lastDay = istDate(new Date(quote.asOf));
  if (lastDay === istDate(now)) return { skip: null, line: `Nifty traded today (last trade ${IST_CLOCK.format(new Date(quote.asOf))} IST).` };
  return { skip: `Nifty has not traded today (last trade on ${lastDay}): market closed.`, line: null };
}

function staleListAlert(stale) {
  const rows = stale.map((l) => `• ${l.name}: covered through ${l.coveredThrough}. Source: ${l.source}`);
  return ['Daily report calendar: dated lists need next year\'s dates.', ...rows,
    'NSE: loaded automatically by blogspro-data@nse-holidays once the circular is in NSE\'s feed; if it was missed, run the nse-holidays job with the new circular\'s PDF link (GitHub Actions > "NSE holiday circular").',
    'Fed/BLS: refreshed weekly by blogspro-data@calendar; if they still lag, check its log. RBI: add to market-events.js.'].join('\n');
}

/**
 * `{ run, lines }` for a daily run at `now`. `fetchImpl` reads the live quote; `notify(text)` sends the alert
 * (null disables it).
 */
export async function dailyRunGate({ now = new Date(), fetchImpl = fetch, notify = null } = {}) {
  const day = tradingDay(now);
  if (!day.trading) return { run: false, lines: [`Skipping: ${day.date} is ${day.reason === 'weekend' ? 'a weekend' : `an ${day.reason}`}.`] };
  const lines = [`${day.date}: ${day.reason}.`];

  if (istMinute(now) >= LIVE_CHECK_FROM_MINUTE) {
    const live = await closedToday(now, fetchImpl).catch((error) => ({ skip: null, line: `Nifty live check unavailable (${error.message}); running.` }));
    if (live.skip) return { run: false, lines: [...lines, `Skipping: ${live.skip}`] };
    return { run: true, lines: [...lines, live.line] };
  }

  const stale = staleEventLists(now);
  if (stale.length === 0 || !notify) return { run: true, lines };
  try {
    await notify(staleListAlert(stale));
    return { run: true, lines: [...lines, `Alerted: ${stale.map((l) => l.name).join(', ')} running out.`] };
  } catch (error) {
    return { run: true, lines: [...lines, `Stale-list alert failed: ${error.message}`] };
  }
}
