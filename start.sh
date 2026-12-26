#!/usr/bin/env bash
# omp-diagram-studio — one-command startup
# Starts: local bridge server (port 4177) + serves the built web UI.
# Usage: ./start.sh [build]   (pass 'build' to rebuild the UI first)
set -euo pipefail
cd "$(dirname "$0")"

if [[ "${1:-}" == "build" || ! -d dist ]]; then
  echo "building web UI…"
  npm run build
fi

echo "omp-diagram-studio → http://${HOST:-127.0.0.1}:${PORT:-4177}"
echo "Ctrl+C shuts the server down cleanly."

cleanup() { kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

npx tsx src/server/main.ts
