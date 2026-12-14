#!/usr/bin/env bash
# Install bh-bridge as a service that starts at boot/login and restarts when it dies.
#
#   bridge/install.sh            systemd user service (no sudo)
#   bridge/install.sh --system   system service under PID 1, run as you (needs sudo).
#                                Survives the user manager being killed, e.g. by an OOM on WSL.
#
# Undo (user):   systemctl --user disable --now bh-bridge && rm ~/.config/systemd/user/bh-bridge.service
# Undo (system): sudo systemctl disable --now bh-bridge && sudo rm /etc/systemd/system/bh-bridge.service
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
port="${BH_BRIDGE_PORT:-47777}"

if [ "${1:-}" = "--system" ]; then
  user="${SUDO_USER:-$(id -un)}"
  home="$(getent passwd "$user" | cut -d: -f6)"
  unit=/etc/systemd/system/bh-bridge.service
  # Only one copy may hold the port: drop the user unit if there is one.
  if [ -f "$home/.config/systemd/user/bh-bridge.service" ]; then
    sudo -u "$user" XDG_RUNTIME_DIR="/run/user/$(id -u "$user")" \
      systemctl --user disable --now bh-bridge 2>/dev/null || true
    rm -f "$home/.config/systemd/user/bh-bridge.service"
  fi
  sed -e "s#__BRIDGE_DIR__#$dir#" -e "s#__USER__#$user#g" -e "s#__HOME__#$home#g" \
    "$dir/bh-bridge-system.service" | sudo tee "$unit" >/dev/null
  sudo systemctl daemon-reload
  sudo systemctl enable bh-bridge
  sudo systemctl restart bh-bridge
else
  unit="$HOME/.config/systemd/user/bh-bridge.service"
  mkdir -p "$(dirname "$unit")"
  sed "s#__BRIDGE_DIR__#$dir#" "$dir/bh-bridge.service" > "$unit"
  systemctl --user daemon-reload
  systemctl --user enable --now bh-bridge
  systemctl --user restart bh-bridge
fi
sleep 0.5
curl -fsS "http://127.0.0.1:$port/health" && echo "  ← bh-bridge is up"
