/**
 * Daily closes for forecasting, from a Yahoo chart response: finished sessions only.
 * Yahoo's daily bars mislead at the newest end. The session that just finished often has an empty close
 * (the quote in `meta` already has it), and a session still trading carries its live price as if it were
 * a close. Forecasting from either makes "the next session" one that is already over, or starts it from a
 * price nobody closed at.
 */

const MS = 1000; // Yahoo times are in seconds

const exchangeDay = (seconds, offset) => new Date((seconds + offset) * MS).toISOString().slice(0, 10);

/** [{ t (ms), close }], oldest first. An empty bar that cannot be filled exactly is left out, never estimated. */
export function completedCloses(json, now) {
  const result = json?.chart?.result?.[0];
  const meta = result?.meta ?? {};
  const offset = meta.gmtoffset ?? 0;
  const session = meta.currentTradingPeriod?.regular;
  const isRunning = (seconds) => Boolean(session) && now < session.end * MS && seconds >= session.start;
  const quoteDay = Number.isFinite(meta.regularMarketTime) ? exchangeDay(meta.regularMarketTime, offset) : null;
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  return (result?.timestamp ?? [])
    .map((seconds, i) => {
      if (isRunning(seconds)) return null;
      const close = closes[i] ?? (exchangeDay(seconds, offset) === quoteDay ? meta.regularMarketPrice : null);
      return { t: seconds * MS, close: Number(close) };
    })
    .filter((p) => p && Number.isFinite(p.close) && p.close > 0);
}
