/** /symbols.json — the allowlisted symbols, written at site build for the chart's symbol search. */
import instruments from '../../../server/src/market/instruments.json';

export function GET() {
  const list = instruments.map(({ symbol, name, kind }) => ({ symbol, name, kind }));
  return new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } });
}
