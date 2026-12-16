#!/bin/bash
# Turns Ask on for the live site. Run it yourself, after the code is on main.
#
#   scripts/ask-go-live.sh                     the connector only (runs on your Claude plan)
#   scripts/ask-go-live.sh you@example.com     also shows the Ask tab to that signed-in TennisCuts account
#
# The connector's secret is kept in ~/.tenniscuts-connector-token (only you can read it) and copied to the
# clipboard. It is never printed. Delete that file and run this again to change the secret.
set -euo pipefail
cd "$(dirname "$0")/.."

SERVICE=tennis-terminal
ENV_FILE="${ASK_ENV_FILE:-$HOME/.tenniscuts-ask.env}"
TOKEN_FILE="$HOME/.tenniscuts-connector-token"

setting() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -1; }
ATP_ID=$(setting ASK_PLAYER_ATP_ID)
PARTNER=$(setting ASK_PARTNER_RANK)
[ -n "$ATP_ID" ] || { echo "Add ASK_PLAYER_ATP_ID=<your ATP id> to $ENV_FILE first." >&2; exit 1; }

EMAIL="${1:-}"
if [ -n "$EMAIL" ]; then
  case "$EMAIL" in *@*.*) ;; *) echo "That does not look like an email address: $EMAIL" >&2; exit 1 ;; esac
fi

[ -s "$TOKEN_FILE" ] || (umask 077 && openssl rand -hex 24 > "$TOKEN_FILE")

vars=(--set "ASK_PLAYER_ATP_ID=$ATP_ID")
[ -n "$PARTNER" ] && vars+=(--set "ASK_PARTNER_RANK=$PARTNER")
[ -n "$EMAIL" ] && vars+=(--set "ASK_ALLOWED_EMAILS=$EMAIL")

# The secret goes in on standard input so it never appears in the process list; the last call redeploys the site.
tr -d '\n' < "$TOKEN_FILE" | railway variables --service "$SERVICE" --set-from-stdin ASK_CONNECTOR_TOKEN --skip-deploys >/dev/null
railway variables --service "$SERVICE" "${vars[@]}" >/dev/null

printf 'Bearer %s' "$(cat "$TOKEN_FILE")" | pbcopy
echo "Done. The site is redeploying (a few minutes)."
echo "Your connector header value is on the clipboard. Connector address: https://tenniscuts.com/api/mcp"
[ -n "$EMAIL" ] && echo "Ask tab: sign in as $EMAIL at https://tenniscuts.com/login"
exit 0
