#!/bin/bash
# Puts the Anthropic API key on your clipboard onto the live site, without showing it anywhere.
#
#   1. In the Console, create a key and click its copy button.
#   2. Run: scripts/ask-set-key.sh
#
# It refuses anything on the clipboard that is not an Anthropic key, and clears the clipboard afterwards.
set -euo pipefail

KEY=$(pbpaste | tr -d '[:space:]')
case "$KEY" in
  sk-ant-*) ;;
  *) echo "The clipboard does not hold an Anthropic API key (it starts with sk-ant-). Copy the key from the Console first." >&2; exit 1 ;;
esac
[ "${#KEY}" -ge 40 ] || { echo "That key looks incomplete. Copy the whole key and try again." >&2; exit 1; }

printf '%s' "$KEY" | railway variables --service tennis-terminal --set-from-stdin ANTHROPIC_API_KEY >/dev/null
printf '' | pbcopy
echo "Done. The key is on the live site and your clipboard is cleared. The site is redeploying (a few minutes)."
