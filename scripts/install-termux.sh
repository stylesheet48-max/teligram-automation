#!/usr/bin/env bash
set -euo pipefail

# One-command Termux installer & launcher for LinkFlow Bot (Standalone Edition).
# Usage in Termux:
#   curl -fsSL https://raw.githubusercontent.com/stylesheet48-max/teligram-automation/main/scripts/install-termux.sh | bash
#
# Installs into $HOME/linkflow-bot (never /storage/emulated/0), preserves your
# local data/linkflow.sqlite database on updates, and starts the single-process
# server (Setup Wizard + Dashboard + live Telegram Bot polling) on port 3000.

REPO_URL="${LINKFLOW_REPO_URL:-https://github.com/stylesheet48-max/teligram-automation.git}"
REPO_BRANCH="${LINKFLOW_BRANCH:-main}"
INSTALL_DIR="${LINKFLOW_DIR:-$HOME/linkflow-bot}"
PORT="${PORT:-3000}"

case "$INSTALL_DIR" in
  /storage/emulated/*|/sdcard/*)
    echo "Error: INSTALL_DIR cannot be on shared Android storage ($INSTALL_DIR)."
    echo "Use Termux home storage instead, e.g. LINKFLOW_DIR=\$HOME/linkflow-bot"
    exit 1
    ;;
esac

echo "==> LinkFlow Bot Standalone Termux Installer"

if command -v pkg >/dev/null 2>&1; then
  if ! command -v git >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
    echo "==> Installing git and nodejs..."
    pkg update -y
    pkg install -y git nodejs
  fi
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is not installed. Run: pkg install -y git"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Run: pkg install -y nodejs"
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js 22+ is required (found $(node -v))."
  if command -v pkg >/dev/null 2>&1; then
    echo "Run: pkg update -y && pkg upgrade -y && pkg install -y nodejs"
  fi
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "==> Updating existing installation in $INSTALL_DIR (preserving data/)..."
  git -C "$INSTALL_DIR" pull --ff-only origin "$REPO_BRANCH" || echo "Note: Could not fast-forward; continuing with local files."
elif [ -d "$INSTALL_DIR" ] && [ -f "$INSTALL_DIR/package.json" ]; then
  echo "==> Using existing directory $INSTALL_DIR..."
else
  echo "==> Cloning repository into $INSTALL_DIR..."
  git clone --depth 1 --branch "$REPO_BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

echo "==> Installing npm dependencies..."
npm install --no-audit --no-fund

if [ -f "data/linkflow.sqlite" ]; then
  echo "==> Existing local database found (data/linkflow.sqlite). Login with your password."
else
  echo "==> First-time setup ready: open http://localhost:${PORT} to enter your password, Bot Token, and optional API keys."
fi

echo "==> Starting standalone LinkFlow Bot on http://localhost:${PORT} ..."
exec env PORT="$PORT" node server.mjs
