#!/usr/bin/env bash
# Serve the Garuda site locally from WSL.
#   ./serve.sh          -> http://localhost:8010
#   ./serve.sh 9000     -> http://localhost:9000
set -euo pipefail
cd "$(dirname "$0")"
PORT="${1:-8010}"
echo "Serving $(pwd) on http://localhost:$PORT"
echo "Stop with Ctrl+C."
exec python3 -m http.server "$PORT" --bind 0.0.0.0
