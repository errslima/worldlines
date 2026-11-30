#!/usr/bin/env bash
# Set the password for https://1f517.com/worldlines/admin/.
# Run it from your machine: ./deploy/set-admin-password.sh
# It logs in to the VPS, asks for the new password there, stores only its scrypt hash
# in /etc/worldlines/worldlines.env and restarts the service (which ends admin sessions).
set -euo pipefail

if [ "${1:-}" != --on-server ]; then
  HOST=${HOST:-ubuntu@54.37.204.161}
  KEY=${KEY:-$HOME/.ssh/qoc_vps_ed25519}
  exec ssh -t -i "$KEY" "$HOST" sudo /srv/worldlines/deploy/set-admin-password.sh --on-server
fi

read -rsp 'New admin password: ' password; echo
read -rsp 'Repeat it: ' repeat; echo
[ "$password" = "$repeat" ] || { echo 'The passwords differ.' >&2; exit 1; }
[ ${#password} -ge 12 ] || { echo 'Use at least 12 characters.' >&2; exit 1; }

hash=$(printf %s "$password" | /srv/worldlines/.venv/bin/python -c \
  'import sys; sys.path.insert(0, "/srv/worldlines"); from admin import password_hash; print(password_hash(sys.stdin.read()))')
umask 077
mkdir -p /etc/worldlines
{ grep -v '^WORLDLINES_ADMIN_PASSWORD_HASH=' /etc/worldlines/worldlines.env 2>/dev/null || true
  echo "WORLDLINES_ADMIN_PASSWORD_HASH=$hash"; } > /etc/worldlines/worldlines.env.new
mv /etc/worldlines/worldlines.env.new /etc/worldlines/worldlines.env
systemctl restart worldlines
echo 'Admin password set. Log in at https://1f517.com/worldlines/admin/'
