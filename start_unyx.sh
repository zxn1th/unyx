#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")"

APP_URL="http://127.0.0.1:3000"
ENV_FILE=".env"

if [ ! -f "$ENV_FILE" ]; then
  cp .env.example "$ENV_FILE"
  echo "Created .env from the sample. Set DATABASE_URL, then run this launcher again."
  exit 1
fi

if ! node -e 'require("dotenv").config({ quiet: true }); process.exit(process.env.DATABASE_URL ? 0 : 1)' >/dev/null 2>&1; then
  echo "DATABASE_URL is missing from .env. Add your PostgreSQL connection, then run this launcher again."
  exit 1
fi

if [ ! -x node_modules/.bin/next ]; then
  echo "Installing Unyx dependencies..."
  npm ci
fi

if [ "$(uname)" = "Darwin" ]; then
  uid="$(id -u)"
  web_plist="$HOME/Library/LaunchAgents/local.unyx.web.plist"
  if launchctl print "gui/$uid/local.unyx.web" >/dev/null 2>&1 && [ -f "$web_plist" ]; then
    echo "Stopping the current Unyx server before rebuilding..."
    launchctl bootout "gui/$uid" "$web_plist" >/dev/null 2>&1 || true
  fi
fi

echo "Building Unyx..."
npm run build

if [ "$(uname)" = "Darwin" ]; then
  echo "Starting Unyx services..."
  python3 scripts/install-openjarvis-services.py

  ready=0
  for _ in $(seq 1 60); do
    if curl --fail --silent --max-time 2 "$APP_URL/api/health" >/dev/null; then
      ready=1
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    echo "Unyx did not finish starting. Check PostgreSQL and DATABASE_URL."
    echo "For a new database, run: npm run db:migrate"
    echo "Startup logs: .openjarvis/local.unyx.web.error.log"
    exit 1
  fi

  open "$APP_URL"
  echo "Unyx is ready at $APP_URL"
  exit 0
fi

echo "Starting Unyx at $APP_URL"
npm run start
