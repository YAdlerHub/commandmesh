#!/usr/bin/env bash
# Starts the production AetherOS core daemon (core/dist/main.js) in the background for CI device
# tests. The HTTP control plane stays on loopback; only the TLS mesh listener binds to all
# interfaces, advertising 10.0.2.2 so the Android emulator (which maps the host to 10.0.2.2) can
# pair against a certificate whose SAN matches.
# Usage: start-core-daemon.sh <state-dir>   (writes core.pid and core.log there)
set -euo pipefail

STATE_DIR="$1"
mkdir -p "$STATE_DIR/data" "$STATE_DIR/workspace"

export AETHEROS_HOST=127.0.0.1
export AETHEROS_PORT="${AETHEROS_PORT:-4317}"
export AETHEROS_MESH_HOST=0.0.0.0
export AETHEROS_MESH_PORT="${AETHEROS_MESH_PORT:-4318}"
export AETHEROS_MESH_ADVERTISE_HOST="${AETHEROS_MESH_ADVERTISE_HOST:-10.0.2.2}"
export AETHEROS_DATA_DIR="$STATE_DIR/data"
export AETHEROS_WORKSPACE_DIR="$STATE_DIR/workspace"
export AETHEROS_WEB_DIR="${AETHEROS_WEB_DIR:-$PWD/apps/web/dist}"
export NODE_ENV=production

nohup node core/dist/main.js > "$STATE_DIR/core.log" 2>&1 &
echo $! > "$STATE_DIR/core.pid"

for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${AETHEROS_PORT}/api/v1/health" > "$STATE_DIR/health.json" 2>/dev/null; then
    echo "core daemon healthy (pid $(cat "$STATE_DIR/core.pid")):"
    cat "$STATE_DIR/health.json"
    echo
    exit 0
  fi
  if ! kill -0 "$(cat "$STATE_DIR/core.pid")" 2>/dev/null; then break; fi
  sleep 1
done
echo "::error::core daemon did not become healthy"
cat "$STATE_DIR/core.log" || true
exit 1
