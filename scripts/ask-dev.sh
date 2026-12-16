#!/bin/bash
# Private test server for the AI assistant, reachable from a phone on the same Wi-Fi (through a gatekeeper).
#
#   scripts/ask-dev.sh
#
# Secrets live in ~/.tenniscuts-ask.env (outside the repo, never committed):
#   ASK_ACCESS_CODE=...        required; the code typed on the page (8+ characters)
#   ASK_MOCK=1                 scripted answers, no AI and no API key; remove it to use the real AI
#   ANTHROPIC_API_KEY=...      needed for the real AI
#   ASK_MODEL=claude-haiku-5-5 optional (default is the cheapest model)
#   ASK_PLAYER_ATP_ID=...      your ATP id; your points come from the weekly ranking pull
#   ASK_PARTNER_RANK=...       optional, your doubles partner's best ranking
#
# The database address is read from the logged-in Railway CLI at start-up, held only in this process, and
# every session is read-only, so this can never change production data.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ASK_ENV_FILE:-$HOME/.tenniscuts-ask.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi
if [ "${#ASK_ACCESS_CODE}" -lt 8 ]; then
  echo "Set ASK_ACCESS_CODE (8+ characters) in $ENV_FILE first." >&2
  exit 1
fi

export TZ=UTC
export PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=20000'
export NEXT_TELEMETRY_DISABLED=1

if [ -z "${DATABASE_URL:-}" ]; then
  for attempt in 1 2 3 4; do
    if DATABASE_URL=$(railway variables --service Postgres --json 2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin)['DATABASE_PUBLIC_URL'])" 2>/dev/null) && [ -n "$DATABASE_URL" ]; then
      break
    fi
    echo "Could not read the database address from Railway (try $attempt of 4)..." >&2
    sleep $((attempt * 3))
  done
  if [ -z "${DATABASE_URL:-}" ]; then
    echo "Railway did not answer. Check the internet connection; if it keeps happening run: railway login" >&2
    exit 1
  fi
  export DATABASE_URL
fi

IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "your-mac-ip")
echo
echo "  On this Mac:     http://localhost:3000/ask"
echo "  On your phone:   http://$IP:3001/ask   (same Wi-Fi)"
echo "  (The Wi-Fi side forwards ONLY the Ask page; the rest of the site and every admin route stay on this Mac.)"
if [ "${ASK_MOCK:-0}" = "1" ]; then echo "  Mode: TEST (scripted answers, no AI, no cost)"; else echo "  Mode: REAL AI (${ASK_MODEL:-claude-haiku-5-5})"; fi
echo

# The dev server itself never listens on the network: dev mode leaves the site's admin /api routes unlocked.
node scripts/ask-proxy.mjs 3001 3000 &
PROXY_PID=$!
trap 'kill $PROXY_PID 2>/dev/null || true' EXIT INT TERM
node_modules/.bin/next dev -H 127.0.0.1 -p 3000
