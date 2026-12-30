/**
 * NSE internals tests — breadth and delivery from the security-wise bhavcopy, index-futures positioning from
 * participant open interest, Nifty put-call ratio from the F&O bhavcopy zip, the session walk-back over holidays,
 * and the MARKET DATA text the writer sees. Fixtures copy the real files' headers and quirks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  fetchNseInternals, internalsToText, parseCmBhavcopy, parseFoBhavcopy, parseParticipantOi, readZipEntry,
} from '../scripts/lib/market-edition/nse-internals.js';

const CM_HEADER = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER';
// Close vs previous close: AAA up, BBB down, CCC unchanged, DDD up. EEE is BE (delivery "-"), left out.
const CM_CSV = [
  CM_HEADER,
  'AAA, EQ, 30-Nov-2026, 100.00, 100, 105, 99, 104, 104.00, 100.00, 1000, 1.00, 10, 600, 60.00',
  'BBB, EQ, 30-Nov-2026, 50.00, 50, 51, 48, 49, 49.00, 50.00, 2000, 1.00, 10, 400, 20.00',
  'CCC, EQ, 30-Nov-2026, 10.00, 10, 10, 10, 10, 10.00, 10.00, 0, 0.00, 0, 0, 0.00',
  'DDD, EQ, 30-Nov-2026, 20.00, 20, 21, 20, 21, 20.50, 20.00, 5000, 1.00, 10, 1000, 20.00',
  'EEE, BE, 30-Nov-2026, 49.44, 48.45, 48.45, 46.97, 48.00, 47.95, 47.36, 4569, 2.16, 62, -, -',
].join('\n');

const OI_CSV = [
  '""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Nov 30, 2026"",,,,,,,,,,,,,,',
  'Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts      ,Total Short Contracts',
  'Client,148569,82166,3056840,242711,3418174,3840147,3501303,4188795,1514823,640070,887882,768487,12618624,9671344',
  'DII,54808,42658,307731,4302413,4865,47934,2229,2387,1831,41315,295927,14592,458484,4660206',
  'FII,39197,125816,3433518,2548671,679074,938725,763158,745467,187851,206636,224455,175561,5485001,4583128',
  'Pro,37547,29481,672218,376512,1147346,1342395,982770,1232553,803177,776482,1099418,705863,4779166,4426597',
  'TOTAL,280121,280121,7470307,7470307,5249459,6169201,5249459,6169201,2507682,1664503,2507682,1664503,23341275,23341275',
].join('\n');

const FO_HEADER = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4';
const foRow = (symbol, type, expiry, strike, side, oi) =>
  `2026-11-30,2026-11-30,FO,NSE,${type},1,,${symbol},,${expiry},${expiry},${strike},${side},X,1,1,1,1,1,1,26150,1,${oi},0,1,1,1,F1,75,,,,,`;
const FO_CSV = [
  FO_HEADER,
  foRow('NIFTY', 'IDO', '2026-12-01', '26000', 'PE', 300), foRow('NIFTY', 'IDO', '2026-12-01', '26200', 'CE', 200),
  foRow('NIFTY', 'IDO', '2026-12-08', '26000', 'PE', 100), foRow('NIFTY', 'IDO', '2026-12-08', '26200', 'CE', 300),
  foRow('BANKNIFTY', 'IDO', '2026-12-29', '60000', 'PE', 999), foRow('NIFTY', 'IDF', '2026-12-29', '', '', 5000),
].join('\n');

/** A one-entry zip archive, as NSE serves its F&O bhavcopy: local header, deflated data, central directory, end. */
function makeZip(name, text) {
  const data = zlib.deflateRawSync(Buffer.from(text));
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(Buffer.byteLength(text), 22); local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(Buffer.byteLength(text), 24); central.writeUInt16LE(nameBuf.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBuf.length, 12); end.writeUInt32LE(30 + nameBuf.length + data.length, 16);
  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
}

test('parseCmBhavcopy counts advances and declines and the value-weighted delivery share of EQ stocks', () => {
  const cm = parseCmBhavcopy(CM_CSV);
  assert.equal(cm.session, '2026-11-30');
  assert.deepEqual([cm.advances, cm.declines, cm.unchanged], [2, 1, 1]);
  // Delivered value 600x100 + 400x50 + 1000x20 = 100,000 of traded value 1000x100 + 2000x50 + 5000x20 = 300,000.
  assert.equal(cm.deliveryPct.toFixed(2), '33.33');
  assert.equal(parseCmBhavcopy('<!DOCTYPE html><html>not found</html>'), null);
});

test('parseParticipantOi reads index-futures long and short contracts per participant', () => {
  const oi = parseParticipantOi(OI_CSV);
  assert.deepEqual(oi.FII, { long: 39197, short: 125816 });
  assert.deepEqual(oi.DII, { long: 54808, short: 42658 });
  assert.equal(oi.TOTAL, undefined);
  assert.equal(parseParticipantOi('nothing here'), null);
});

test('parseFoBhavcopy gives the Nifty put-call ratio by open interest, nearest expiry and all expiries', () => {
  const pcr = parseFoBhavcopy(FO_CSV);
  assert.equal(pcr.expiry, '2026-12-01');
  assert.equal(pcr.near, 1.5);
  assert.equal(pcr.all, 0.8);
  assert.equal(parseFoBhavcopy(FO_HEADER), null);
});

test('readZipEntry inflates the first file of a zip archive', () => {
  assert.equal(readZipEntry(makeZip('fo.csv', FO_CSV)), FO_CSV);
  assert.throws(() => readZipEntry(Buffer.from('<html>')), /not a zip/);
});

/** NSE archives as of a given set of published sessions; anything else is a 404 HTML page, as NSE serves it. */
function archiveFetch(files) {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const body = Object.entries(files).find(([key]) => url.endsWith(key))?.[1];
    if (body === undefined) return { ok: false, status: 404, text: async () => '<html>404</html>' };
    return {
      ok: true, status: 200,
      text: async () => String(body),
      arrayBuffer: async () => { const b = Buffer.isBuffer(body) ? body : Buffer.from(body); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
    };
  };
  return { fetchImpl, urls };
}

test('fetchNseInternals uses the latest published session and the one before it, skipping holidays', async () => {
  const prevOi = OI_CSV.replace('FII,39197,125816', 'FII,40000,120000').replace('DII,54808,42658', 'DII,50000,45000');
  const prevCm = CM_CSV.replace(/30-Nov-2026/g, '27-Nov-2026').replace('600, 60.00', '300, 30.00');
  const { fetchImpl, urls } = archiveFetch({
    'sec_bhavdata_full_30112026.csv': CM_CSV, 'sec_bhavdata_full_27112026.csv': prevCm,
    'fao_participant_oi_30112026.csv': OI_CSV, 'fao_participant_oi_27112026.csv': prevOi,
    'BhavCopy_NSE_FO_0_0_0_20261130_F_0000.csv.zip': makeZip('fo.csv', FO_CSV),
  });
  // 1 Dec 2026, 12:30 IST: today's files are not out yet; 28-29 Nov is a weekend.
  const internals = await fetchNseInternals({ fetchImpl, now: new Date(Date.UTC(2026, 11, 1, 7, 0)) });
  assert.equal(internals.session, '2026-11-30');
  assert.equal(internals.previousSession, '2026-11-27');
  assert.deepEqual([internals.breadth.advances, internals.breadth.declines], [2, 1]);
  assert.equal(internals.delivery.pct.toFixed(2), '33.33');
  assert.equal(internals.delivery.previousPct.toFixed(2), '23.33');
  assert.deepEqual(internals.futures.FII, { long: 39197, short: 125816, net: -86619, change: -6619 });
  assert.deepEqual(internals.futures.DII, { long: 54808, short: 42658, net: 12150, change: 7150 });
  assert.equal(internals.pcr.near, 1.5);
  assert.ok(urls.every((u) => u.startsWith('https://nsearchives.nseindia.com/')), 'only the archive host, never the blocked site');
  assert.ok(urls.length <= 12, `${urls.length} requests`);
});

test('fetchNseInternals returns null when no session is published, and keeps the parts that did load', async () => {
  const none = await fetchNseInternals({ fetchImpl: archiveFetch({}).fetchImpl, now: new Date(Date.UTC(2026, 11, 1, 7, 0)) });
  assert.equal(none, null);
  const failing = async (url) => {
    if (url.endsWith('sec_bhavdata_full_30112026.csv')) return { ok: true, status: 200, text: async () => CM_CSV };
    throw new Error('network down');
  };
  const partial = await fetchNseInternals({ fetchImpl: failing, now: new Date(Date.UTC(2026, 11, 1, 7, 0)) });
  assert.equal(partial.breadth.advances, 2);
  assert.equal(partial.futures, null);
  assert.equal(partial.pcr, null);
  assert.equal(partial.delivery.previousPct, null);
});

test('internalsToText names the session and states every figure, so the writer can cite it', () => {
  const text = internalsToText({
    session: '2026-11-30', previousSession: '2026-11-27',
    breadth: { advances: 1234, declines: 1456, unchanged: 78 },
    delivery: { pct: 41.234, previousPct: 38.9 },
    futures: { FII: { long: 39197, short: 125816, net: -86619, change: -6619 }, DII: { long: 54808, short: 42658, net: 12150, change: 7150 } },
    pcr: { expiry: '2026-12-01', near: 1.5, all: 1.198 },
  });
  assert.match(text, /^NSE market internals \(end of day, session Mon 30 Nov 2026\):/);
  assert.match(text, /Advances 1,234, declines 1,456, unchanged 78 \(advance\/decline ratio 0\.85\)/);
  assert.match(text, /Delivery 41\.23% of traded value \(38\.90% on Fri 27 Nov\)/);
  assert.match(text, /FII index futures: net short 86,619 contracts \(long 24% of positions\); the net short widened by 6,619 contracts from 80,000 on Fri 27 Nov/);
  assert.match(text, /DII index futures: net long 12,150 contracts \(long 56% of positions\); the net long widened by 7,150 contracts from 5,000 on Fri 27 Nov/);
  assert.match(text, /Nifty put-call ratio \(open interest\): 1\.50 for the Tue 1 Dec expiry, 1\.20 across all expiries/);
  assert.equal(internalsToText(null), '');
});

test('the futures line says in words which way the net position moved', () => {
  const line = (net, change) => internalsToText({ session: '2026-12-30', previousSession: '2026-12-29', futures: { FII: { long: 22, short: 78, net, change } } });
  // The brief of 30 Dec 2026 read "net long position down 5,396" as the short contracting.
  assert.match(line(-90613, -5396), /net short 90,613 contracts .*; the net short widened by 5,396 contracts from 85,217 on Tue 29 Dec/);
  assert.match(line(-85117, 1502), /; the net short narrowed by 1,502 contracts from 86,619 on Tue 29 Dec/);
  assert.match(line(4000, -1000), /; the net long narrowed by 1,000 contracts from 5,000 on Tue 29 Dec/);
  assert.match(line(2000, 5000), /net long 2,000 contracts .*; it was net short 3,000 on Tue 29 Dec/);
  assert.match(line(-500, 0), /; unchanged since Tue 29 Dec/);
  assert.match(line(-500, null), /% of positions\)$/);
});
