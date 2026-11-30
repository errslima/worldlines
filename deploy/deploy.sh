#!/usr/bin/env bash
# Install the app to /srv/worldlines on the VPS and restart it (served at https://1f517.com/worldlines/).
set -euo pipefail

HOST=${HOST:-ubuntu@54.37.204.161}
KEY=${KEY:-$HOME/.ssh/qoc_vps_ed25519}
SSH="ssh -i $KEY -o BatchMode=yes"
cd "$(dirname "$0")/.."

rsync -az --delete --exclude .git --exclude .venv --exclude data --exclude __pycache__ \
  --exclude .pytest_cache --exclude .DS_Store -e "$SSH" ./ "$HOST:/tmp/worldlines-src/"
$SSH "$HOST" 'set -e
sudo rsync -a --delete --exclude .venv --chown=root:root --chmod=D755,F644 /tmp/worldlines-src/ /srv/worldlines/
sudo chmod 755 /srv/worldlines/deploy/*.sh
[ -x /srv/worldlines/.venv/bin/python ] || sudo python3 -m venv /srv/worldlines/.venv
sudo /srv/worldlines/.venv/bin/pip install -q --disable-pip-version-check -r /srv/worldlines/deploy/requirements.txt
sudo install -m 644 /srv/worldlines/deploy/worldlines.service /etc/systemd/system/worldlines.service
sudo systemctl daemon-reload
sudo systemctl enable -q worldlines
sudo systemctl restart worldlines
for _ in $(seq 20); do curl -fsS http://127.0.0.1:8777/api/health >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS http://127.0.0.1:8777/api/health'
echo
echo "Deployed $(git rev-parse --short HEAD 2>/dev/null || echo working-tree) to https://1f517.com/worldlines/"
