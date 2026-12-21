#!/usr/bin/env bash
# Forced command for the admin portal's Dispatch buttons. sshd runs this instead of whatever the
# caller asked for, and hands the caller's words over in SSH_ORIGINAL_COMMAND. The only accepted
# words are the three pulse frequencies; everything else is refused.
#
# ~pulse-dispatch/.ssh/authorized_keys:
#   command="/opt/blogspro-pulse/dispatch-pulse.sh",restrict ssh-ed25519 AAAA... blogspro-api-dispatch
set -euo pipefail

freq="${SSH_ORIGINAL_COMMAND:-}"
case "$freq" in
  hourly|daily|weekly) ;;
  *) echo "refused: expected hourly, daily or weekly" >&2; exit 64 ;;
esac

# --no-block: the units are oneshot and run for hours, so wait for the queueing, not the run.
exec sudo -n /usr/bin/systemctl start --no-block "blogspro-pulse@${freq}.service"
