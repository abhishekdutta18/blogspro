#!/usr/bin/env bash
# Homepage data files on blogspro-ai-vps, one job per name:
#   markets    blogspro-markets.timer,           every 5 min  -> data/markets.json   (Yahoo quotes, intraday points)
#   markets-extended blogspro-data@markets-extended.timer, every 15 min -> data/markets/{indices,fx,commodities,crypto}.json
#                (Yahoo quotes for the ten largest economies' indices, more FX, commodities, crypto; markets that are
#                shut are not requested)
#   rates      blogspro-data@rates.timer,        hourly       -> data/markets/rates.json (country 10-year yields: official feeds,
#                OECD monthly averages, worldgovernmentbonds.com through headless Chrome)
#   changes    blogspro-data@changes.timer,      daily        -> data/markets/changes.json (closes a month and a year back for the
#                Markets table's 1M and 1Y columns; Yahoo daily history, a few instruments at a time)
#   policy     blogspro-policy.timer,            every 30 min -> data/policy.json    (RBI, Forex Factory, MoSPI macro + history)
#   bonds      blogspro-data@bonds.timer,        hourly       -> data/bonds.json     (CCIL yield curve, tenor yields)
#   movers     blogspro-data@movers.timer,       every 15 min -> data/movers.json    (index best/worst 5; idles while markets are shut)
#   forecasts  blogspro-data@forecasts.timer,    daily        -> data/forecasts.json (TimesFM via BigQuery)
#   macros     blogspro-data@macros.timer,       daily        -> data/macros.json    (top-10 economies: OECD, IMF, World Bank, BIS, NBS, MoSPI, IBGE, e-Stat)
#   wickline   blogspro-data@wickline.timer,     every 15 min -> data/wickline.json  (NSE sector heatmap, economic calendar)
#   stocks     blogspro-data@stocks.timer,       every 15 min -> data/stocks.json    (100 largest NSE stocks: quotes, 6 months of closes)
#   intraday   blogspro-data@intraday.timer,     every 15 min -> data/intraday.json  (same stocks: last hour, day and week; idles while NSE is shut)
#   charts     blogspro-data@charts.timer,       hourly       -> data/charts/*.svg   (standalone SVG charts from the files above)
#   calendar   blogspro-data@calendar.timer,     weekly       -> data/market-calendar.json (Fed FOMC + BLS release dates;
#                                                                 read by the daily report on this VPS, not copied)
#   nse-holidays blogspro-data@nse-holidays.timer, every 30 min -> data/nse-holidays.json (watches NSE's circulars feed
#                for a missing year's holiday circular; no request once loaded; not copied)
#   nse-holidays <circular-url>  on demand       -> the same, from one given circular PDF
# Each run writes its output atomically under <web root>/data and copies it to blogspro-web-vps, which serves it
# at https://blogspro.in/data/. The pulse runner's full rsync also carries these files.
# A run where every source failed leaves the previous output in place and exits non-zero.
set -euo pipefail

readonly WEB_ROOT=/var/www/blogspro
readonly WEB_VPS=ubuntu@10.0.0.159
readonly STATE_DIR=/var/lib/blogspro-pulse

name="${1:-}"
extra=()
copy_to_web=1
case "$name" in
  markets | policy | bonds | macros | forecasts | wickline | stocks | intraday) OUT="data/${name}.json" ;;
  movers) OUT="data/movers.json"; extra=(--state "$STATE_DIR/constituents.json") ;;
  markets-extended) OUT="data/markets" ;;
  rates) OUT="data/markets/rates.json" ;;
  changes) OUT="data/markets/changes.json" ;;
  charts) OUT="data/charts" ;;
  calendar) OUT="data/market-calendar.json"; copy_to_web=0 ;;
  nse-holidays)
    # No link: watch NSE's feed. A link is checked again in the script; this only stops an option-like argument.
    OUT="data/nse-holidays.json"; copy_to_web=0
    circular="${2:-}"
    if [[ -n "$circular" ]]; then
      [[ "$circular" == https://nsearchives.nseindia.com/content/circulars/*.pdf ]] || {
        echo "usage: $0 nse-holidays [https://nsearchives.nseindia.com/content/circulars/<ref>.pdf]" >&2; exit 2; }
      extra=(--circular "$circular")
    fi ;;
  *) echo "usage: $0 markets|markets-extended|rates|changes|policy|bonds|macros|movers|forecasts|wickline|stocks|intraday|charts|calendar|nse-holidays [url]" >&2; exit 2 ;;
esac
readonly OUT

cd "$WEB_ROOT"
node "scripts/publish-home-${name}.js" --out "$OUT" "${extra[@]}"
# The calendar files only feed the daily report on this VPS; the homepage does not read them.
(( copy_to_web )) || exit 0
# rsync writes to a temp file and renames it, so the web server never serves a partial file. A directory is
# copied by its contents (trailing slash) so charts land in data/charts/, not data/charts/charts/.
if [[ -d "$OUT" ]]; then
  rsync -a --mkpath -e "ssh -o BatchMode=yes -o ConnectTimeout=10" "$OUT/" "$WEB_VPS:$WEB_ROOT/$OUT/"
else
  rsync -a --mkpath -e "ssh -o BatchMode=yes -o ConnectTimeout=10" "$OUT" "$WEB_VPS:$WEB_ROOT/$OUT"
fi
