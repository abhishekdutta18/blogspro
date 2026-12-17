#!/usr/bin/env bash
# Copies just-deployed paths from the pulse VPS web root to the web VPS that actually serves blogspro.in.
# Runs ON the pulse VPS, fed over ssh by .github/workflows/deploy.yml (`ssh pulse bash -s -- <paths> < relay-to-web.sh`),
# so nothing has to be installed. The web VPS has only a private address; the pulse VPS already holds the ssh key
# that run-pulse.sh uses for the same copy, so CI needs no new access.
# Paths are relative to the web root. sitemap.xml and robots.txt stay with the server, as in deploy.yml.
set -euo pipefail

readonly WEB_ROOT="${WEB_ROOT:-/var/www/blogspro}"
readonly WEB_VPS="${WEB_VPS:-ubuntu@10.0.0.159}"
# Same exclusions as run-pulse.sh, so credentials on this host can never be published.
readonly EXCLUDES=(.git node_modules '.env' '.env.*' '*.pem' '*.key' '*adminsdk*.json' '*service-account*.json' sitemap.xml robots.txt)

(( $# > 0 )) || { echo "usage: relay-to-web.sh <path>..." >&2; exit 64; }

# Paths arrive as ssh arguments: refuse anything that could be read as an option, climb out of the web root or inject a shell word.
for path in "$@"; do
  if [[ ! "$path" =~ ^[A-Za-z0-9._@+][A-Za-z0-9._@+/-]*$ || "$path" == *..* ]]; then
    echo "refusing unsafe path: $path" >&2
    exit 64
  fi
done

cd "$WEB_ROOT"
for path in "$@"; do
  [[ -e "$path" ]] || { echo "missing in $WEB_ROOT on this host: $path (did the earlier sync step run?)" >&2; exit 66; }
done

excludes=()
for pattern in "${EXCLUDES[@]}"; do excludes+=(--exclude="$pattern"); done
rsync -azR "${excludes[@]}" -e "ssh -o BatchMode=yes" -- "$@" "$WEB_VPS:$WEB_ROOT/"
echo "relayed $# path(s) to $WEB_VPS:$WEB_ROOT"
