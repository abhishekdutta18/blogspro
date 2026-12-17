/**
 * Daily closes for forecasting, from a Yahoo chart response: finished sessions only.
 * Yahoo's daily bars mislead at the newest end. The session that just finished often has an empty close
 * (the quote in `meta` already has it), and a session still trading carries its live price as if it were
 * a close. Forecasting from either makes "the next session" one that is already over, or starts it from a
 * price nobody closed at.
 */

const MS = 1000; // Yahoo times are in seconds

const exchangeDay = (seconds, offset) => new Date((seconds + offset) * MS).toISOString().slice(0, 10);

/**
 * [{ t (ms), close }], oldest first. An empty bar that cannot be filled exactly is left out, never estimated.
 * Only the newest bar can be the session still trading: an overnight market's window opens before the
 * previous finished bar too, so the window alone cannot tell them apart.
 * `continuous` is for markets that never close: there the next bar's open is the previous close (within
 * 0.04% for BTC and ETH over a year), which fills a close Yahoo has not published yet.
 */
export function completedCloses(json, now, { continuous = false } = {}) {
  const result = json?.chart?.result?.[0];
  const meta = result?.meta ?? {};
  const offset = meta.gmtoffset ?? 0;
  const session = meta.currentTradingPeriod?.regular;
  const timestamps = result?.timestamp ?? [];
  const isRunning = (seconds, i) => i === timestamps.length - 1 && Boolean(session) && now < session.end * MS && seconds >= session.start;
  const quoteDay = Number.isFinite(meta.regularMarketTime) ? exchangeDay(meta.regularMarketTime, offset) : null;
  // The quote is a close only when it belongs to a session that has finished, not the one trading now.
  const isQuoteFinal = !session || meta.regularMarketTime < session.start || now >= session.end * MS;
  const quote = result?.indicators?.quote?.[0] ?? {};
  const closes = quote.close ?? [];
  const nextOpen = (i) => (continuous && Number(quote.open?.[i + 1]) > 0 ? quote.open[i + 1] : null);
  return timestamps
    .map((seconds, i) => {
      if (isRunning(seconds, i)) return null;
      const quoted = isQuoteFinal && exchangeDay(seconds, offset) === quoteDay ? meta.regularMarketPrice : null;
      return { t: seconds * MS, close: Number(closes[i] ?? quoted ?? nextOpen(i)) };
    })
    .filter((p) => p && Number.isFinite(p.close) && p.close > 0);
}
