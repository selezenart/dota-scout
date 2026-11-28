#!/bin/sh
# Captain's Draft Board local helper (macOS/Linux).
# One-time setup: npm ci --ignore-scripts, then start this and sign the bot in at http://127.0.0.1:8765 (or npm run bot-login).
# steam-key.txt now lives in the helper data folder (see README.md).
# Optional overrides: DOTA_CONSOLE_LOG=/path/to/console.log DOTA_ACCOUNT_ID=123456789 ./start.sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20 or newer is required. Install it from https://nodejs.org and run this script again."
  exit 1
fi
if [ ! -d node_modules/steam-user ]; then
  echo "Installing the helper's one dependency (steam-user)..."
  npm ci --ignore-scripts || exit 1
fi
exec node server.mjs
