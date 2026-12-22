#!/usr/bin/env bash
set -euo pipefail

# Termux helper script for running the standalone LinkFlow Bot server.
# Requires Node.js 22+ (for built-in node:sqlite) and must run inside
# Termux home storage ($HOME), not /storage/emulated/0 or /sdcard.

PROJECT_DIR="$(pwd)"

case "$PROJECT_DIR" in
  /storage/emulated/*|/sdcard/*)
    echo "Error: Shared Android storage ($PROJECT_DIR) does not support symlinks or native modules."
    echo "Clone or move this project into Termux home storage (for example: ~/linkflow-bot) and re-run."
    exit 1
    ;;
esac

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed."
  echo "Run: pkg update && pkg install -y nodejs git"
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js 22+ is required (found $(node -v))."
  echo "Run: pkg update && pkg upgrade -y && pkg install -y nodejs"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies with npm..."
  npm install --no-audit --no-fund
fi

PORT="${PORT:-3000}"
echo "Starting standalone LinkFlow Bot (SQLite + live polling) on http://localhost:${PORT} ..."
exec env PORT="$PORT" node server.mjs
