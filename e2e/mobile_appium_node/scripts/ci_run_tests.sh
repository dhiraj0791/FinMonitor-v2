#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.."

if [ -n "${GITHUB_PATH:-}" ] && [ -f "$GITHUB_PATH" ]; then
  while IFS= read -r p; do PATH="$p:$PATH"; done < "$GITHUB_PATH"
  export PATH
fi

adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0

if [ -n "${APP_PATH:-}" ] && [ -f "$APP_PATH" ]; then
  adb install -r "${APP_PATH}"
fi

if [ -f "package-lock.json" ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

if ! curl -fs http://127.0.0.1:4723/status >/dev/null; then
  if ! command -v appium >/dev/null 2>&1; then
    npm install -g appium@2 >/dev/null
    appium driver install uiautomator2 >/dev/null 2>&1 || true
  fi
  appium --log-level warn > /tmp/appium.log 2>&1 &
  for _ in $(seq 1 60); do
    curl -fs http://127.0.0.1:4723/status >/dev/null && break
    sleep 1
  done
fi

if ! curl -fs http://127.0.0.1:4723/status >/dev/null; then
  echo "Appium did not start"
  cat /tmp/appium.log
  node utils/generateFallbackReport.js
  exit 1
fi

node node_modules/@wdio/cli/bin/wdio.js run wdio.conf.js
code=$?

if [ ! -f "reports/mobile_e2e_node_latest.xlsx" ]; then
  node utils/generateFallbackReport.js
fi

cp /tmp/appium.log reports/appium.log 2>/dev/null || true
exit $code
