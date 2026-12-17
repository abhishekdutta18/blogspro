#!/usr/bin/env bash
# Installs a new build of server/ on the web VPS, restarts blogspro-api and rolls back if it does not come up healthy.
# Install ONCE on the web VPS by hand (see README, "Deploying the API"):
#   sudo install -o root -g root -m 0755 deploy/vps/deploy-api.sh /usr/local/sbin/blogspro-deploy-api
# and allow only this script for the deploy user, in /etc/sudoers.d/blogspro-deploy-api:
#   ubuntu ALL=(root) NOPASSWD: /usr/local/sbin/blogspro-deploy-api
# CI streams a gzip tarball of server/ on stdin through the pulse VPS (deploy.yml, "Deploy API").
# server/ has no runtime dependencies, so there is no npm step. The database lives in /var/lib/blogspro-api and is never touched.
set -euo pipefail

readonly APP_DIR="${APP_DIR:-/opt/blogspro-api}"
readonly SERVICE="${SERVICE:-blogspro-api}"
readonly ENV_FILE="${ENV_FILE:-/etc/blogspro-api.env}"
readonly HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-20}"
readonly HEALTH_WAIT="${HEALTH_WAIT:-1}"
readonly SYSTEMCTL="${SYSTEMCTL:-systemctl}"
readonly CURL="${CURL:-curl}"
readonly NEW_DIR="$APP_DIR.new" PREV_DIR="$APP_DIR.prev" FAILED_DIR="$APP_DIR.failed"

log() { echo "[deploy-api] $*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# Reads only the PORT line: the env file also holds secrets, so it is never sourced or printed.
health_url() {
  local port=8787 line
  if [[ -r "$ENV_FILE" ]] && line=$(grep -E '^PORT=' "$ENV_FILE" | tail -n1); then
    port=${line#PORT=}; port=${port//\"/}
  fi
  [[ "$port" =~ ^[0-9]+$ ]] || die "PORT in $ENV_FILE is not a number"
  echo "http://127.0.0.1:$port/api/health"
}

wait_healthy() {
  local url attempt
  url=$(health_url)
  for ((attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt++)); do
    if "$SYSTEMCTL" is-active --quiet "$SERVICE" && "$CURL" -fsS --max-time 3 "$url" 2>/dev/null | grep -q '"ok":true'; then
      log "healthy after $attempt check(s): $url"
      return 0
    fi
    sleep "$HEALTH_WAIT"
  done
  return 1
}

rollback() {
  log "rolling back to the previous release"
  rm -rf "$FAILED_DIR"
  mv "$APP_DIR" "$FAILED_DIR"
  mv "$PREV_DIR" "$APP_DIR"
  "$SYSTEMCTL" restart "$SERVICE"
  wait_healthy || die "rollback is not healthy either; check: journalctl -u $SERVICE -n 80"
}

main() {
  [[ ! -t 0 ]] || die "expected a gzip tarball of server/ on stdin"
  rm -rf "$NEW_DIR"; mkdir -p "$NEW_DIR"
  tar -xzf - -C "$NEW_DIR" --no-same-owner --no-same-permissions
  [[ -f "$NEW_DIR/index.js" && -f "$NEW_DIR/package.json" ]] || { rm -rf "$NEW_DIR"; die "tarball is not a server/ build (no index.js or package.json)"; }
  if [[ $EUID -eq 0 ]]; then chown -R root:root "$NEW_DIR"; fi
  chmod -R go-w,a+rX "$NEW_DIR"

  local had_previous=false
  if [[ -d "$APP_DIR" ]]; then
    had_previous=true
    rm -rf "$PREV_DIR"
    mv "$APP_DIR" "$PREV_DIR"
  fi
  mv "$NEW_DIR" "$APP_DIR"
  log "installed $(cat "$APP_DIR/REVISION" 2>/dev/null || echo 'unknown revision'); restarting $SERVICE"
  "$SYSTEMCTL" restart "$SERVICE"

  if wait_healthy; then
    log "deployed"
    return 0
  fi
  log "ERROR: $SERVICE did not become healthy"
  $had_previous || die "no previous release to roll back to"
  rollback
  die "new release failed its health check; the previous release is running again"
}

main
