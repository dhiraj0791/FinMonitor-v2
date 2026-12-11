#!/usr/bin/env bash
set -euo pipefail

# Inject GITHUB_PATH entries so Node/npm remain reachable inside android-emulator-runner subshells
if [[ -n "${GITHUB_PATH:-}" && -f "${GITHUB_PATH}" ]]; then
  while IFS= read -r p || [[ -n "${p}" ]]; do
    [[ -n "${p}" ]] && export PATH="${p}:${PATH}"
  done < "${GITHUB_PATH}"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPIUM_NODE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${APPIUM_NODE_DIR}/../.." && pwd)"

APK_PATH="${ANDROID_APK_PATH:-${REPO_ROOT}/mobile/android/app/build/outputs/apk/release/app-release.apk}"
if [[ ! -f "${APK_PATH}" ]]; then
  echo "ERROR: Android APK not found at ${APK_PATH}"
  exit 1
fi
export ANDROID_APK_PATH="${APK_PATH}"

API_PID=""
APPIUM_PID=""
cleanup() {
  local code=$?
  if [[ -n "${APPIUM_PID}" ]]; then kill "${APPIUM_PID}" 2>/dev/null || true; fi
  if [[ -n "${API_PID}" ]]; then kill "${API_PID}" 2>/dev/null || true; fi
  return "${code}"
}
trap cleanup EXIT

# Start throwaway FinMonitor FastAPI server on 0.0.0.0:8771 (APK calls 10.0.2.2:8771)
if [[ -z "${E2E_API_LOG:-}" ]]; then
  API_PORT="${E2E_API_PORT:-8771}"
  API_TMP_DIR="$(mktemp -d)"
  export E2E_API_LOG="${API_TMP_DIR}/api.log"
  export E2E_API_URL="http://127.0.0.1:${API_PORT}"

  PY_BIN="${REPO_ROOT}/backend/.venv/bin/python"
  if [[ ! -x "${PY_BIN}" ]]; then
    PY_BIN="$(command -v python3)"
  fi

  (
    cd "${REPO_ROOT}/backend"
    export PYTHONUNBUFFERED=1
    export DATABASE_URL="sqlite:///${API_TMP_DIR}/mobile_e2e.db"
    export SECRET_KEY="appium-e2e-secret-key-at-least-32-bytes-long"
    export DEBUG="false"
    export EMAIL_VERIFICATION_REQUIRED="true"
    export PREDICTION_TRAINING="inline"
    export SMTP_HOST=""
    export CORS_ORIGINS="*"
    export UPLOADS_DIR="${API_TMP_DIR}/uploads"
    export USER_MODELS_DIR="${API_TMP_DIR}/models"
    export RATE_LIMIT_ENABLED="false"
    export RATE_LIMIT_AUTH_PER_MINUTE="1000"
    export RATE_LIMIT_GENERATE_PER_MINUTE="1000"
    "${PY_BIN}" -m uvicorn app.main:app --host 0.0.0.0 --port "${API_PORT}" --log-level info > "${E2E_API_LOG}" 2>&1
  ) &
  API_PID=$!

  echo "Waiting for throwaway backend at ${E2E_API_URL}/api/health..."
  for i in $(seq 1 45); do
    if curl -sf "${E2E_API_URL}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  if ! curl -sf "${E2E_API_URL}/api/health" >/dev/null 2>&1; then
    echo "ERROR: Throwaway FastAPI server failed to start:"
    cat "${E2E_API_LOG}" || true
    exit 1
  fi
fi

# Wait for Android emulator boot completion and disable animations for speed/determinism
adb wait-for-device
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true
adb install -r "${APK_PATH}"

cd "${APPIUM_NODE_DIR}"
if [[ ! -d "node_modules" ]]; then
  npm ci
fi

if ! command -v appium >/dev/null 2>&1; then
  npm install -g appium
  appium driver install uiautomator2
fi

appium --address 127.0.0.1 --port 4723 --log-level warn > /tmp/appium.log 2>&1 &
APPIUM_PID=$!

echo "Waiting for Appium server on 127.0.0.1:4723..."
for i in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:4723/status" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

set +e
node node_modules/@wdio/cli/bin/wdio.js run wdio.conf.js
WDIO_CODE=$?
set -e

if [[ ! -f "${APPIUM_NODE_DIR}/reports/appium-report.xlsx" ]]; then
  FALLBACK_REASON="WDIO exited with code ${WDIO_CODE}; check /tmp/appium.log and ${E2E_API_LOG}" \
    node utils/generateFallbackReport.js || true
fi

if [[ "${WDIO_CODE}" -ne 0 ]]; then
  echo "=== Appium log tail ==="
  tail -n 60 /tmp/appium.log || true
  echo "=== Throwaway API log tail ==="
  tail -n 60 "${E2E_API_LOG}" || true
fi

exit "${WDIO_CODE}"
