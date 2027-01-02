/**
 * When each market trades, so the 15-minute extended job only asks Yahoo about instruments that can have
 * moved. Windows are UTC minutes after midnight on weekdays with a margin for the closing prints; they ignore
 * lunch breaks, holidays and daylight saving (the margin covers the shift, a holiday costs a few requests).
 */

const HOUR = 60;
const MINUTES_PER_DAY = 24 * HOUR;
const SUNDAY = 0;
const FRIDAY = 5;
const SATURDAY = 6;
const WEEK_OPEN_SUNDAY_UTC_MIN = 22 * HOUR; // FX and futures reopen Sunday 22:00 UTC
const WEEK_CLOSE_FRIDAY_UTC_MIN = 22 * HOUR; // and close Friday 22:00 UTC

/** Instruments with no previous fetch in this long are fetched once even when their market is shut. */
export const CATCH_UP_MS = 20 * 60 * 60 * 1000;

const tradingWindow = (open, close) => Object.freeze({ kind: 'window', open, close });

export const MARKET_HOURS = Object.freeze({
  US: tradingWindow(13 * HOUR + 15, 21 * HOUR + 30), // NYSE, Nasdaq, TSX, Cboe: 09:30-16:00 New York in both DST seasons
  EU: tradingWindow(5 * HOUR + 45, 16 * HOUR + 35), // Xetra, Paris, Milan, London, Euro Stoxx
  IN: tradingWindow(3 * HOUR + 30, 10 * HOUR + 30), // NSE, BSE 09:00-16:00 IST
  JP: tradingWindow(0, 7 * HOUR), // Tokyo 09:00-15:30 JST
  CN: tradingWindow(1 * HOUR + 15, 8 * HOUR + 15), // Shanghai, Shenzhen and Hong Kong
  KR: tradingWindow(0, 7 * HOUR), // Seoul 09:00-15:30 KST
  TW: tradingWindow(45, 6 * HOUR + 15), // Taipei 09:00-13:30
  AU: tradingWindow(0, 6 * HOUR + 30), // Sydney 10:00-16:00; in its summer time the first hour (23:00 UTC) waits for the next run
  SEA: tradingWindow(45, 9 * HOUR + 30), // Singapore, Kuala Lumpur, Jakarta: 01:00 to about 09:15 UTC
  BR: tradingWindow(12 * HOUR + 45, 20 * HOUR + 30), // B3 10:00-17:00 Brasília
  WEEK: Object.freeze({ kind: 'week' }), // FX and futures: Sunday 22:00 to Friday 22:00 UTC
  ALWAYS: Object.freeze({ kind: 'always' }), // crypto
});

function weekOpen(day, minutes) {
  if (day === SATURDAY) return false;
  if (day === SUNDAY) return minutes >= WEEK_OPEN_SUNDAY_UTC_MIN;
  if (day === FRIDAY) return minutes < WEEK_CLOSE_FRIDAY_UTC_MIN;
  return true;
}

/** True while `market` (a MARKET_HOURS key) trades. An unknown key counts as open so it is never starved. */
export function isOpen(market, now) {
  const hours = MARKET_HOURS[market];
  if (!hours || hours.kind === 'always') return true;
  const date = new Date(now);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * HOUR + date.getUTCMinutes();
  if (hours.kind === 'week') return weekOpen(day, minutes);
  if (day === SUNDAY || day === SATURDAY) return false;
  return minutes >= hours.open && minutes <= hours.close;
}

/**
 * The instruments worth a request now: market open, or no row yet, or the row was fetched over CATCH_UP_MS
 * ago (or before rows carried `fetchedAt`). `previous` is the group's last file (or null).
 */
export function selectDue(instruments, previous, now) {
  const fetchedAt = new Map((Array.isArray(previous?.items) ? previous.items : []).map((item) => [item.symbol, item.fetchedAt]));
  return instruments.filter((instrument) => {
    if (isOpen(instrument.hours, now)) return true;
    const last = fetchedAt.get(instrument.symbol);
    return !Number.isFinite(last) || now - last > CATCH_UP_MS;
  });
}
