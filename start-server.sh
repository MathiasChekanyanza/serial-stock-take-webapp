#!/bin/sh
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Install Node.js 22.5 or newer from https://nodejs.org and run this again."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first run only)..."
  npm install --no-audit --no-fund
fi

if [ ! -f "dist/index.html" ]; then
  echo "Building React PWA frontend (first run only)..."
  npm run build
fi

exec node server/index.js "$@"
