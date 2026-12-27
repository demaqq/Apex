#!/usr/bin/env bash
# Starts the app with the sandbox payment provider and logged SMS, runs every browser suite, and reports all failures.
set -uo pipefail
cd "$(dirname "$0")/../.."
PORT="${PORT:-3000}"
LOG="${TMPDIR:-/tmp}/apex-vite-$PORT.log"
export PAYMENT_PROVIDER=sandbox SMS_PROVIDER=log SMS_LIMIT_PER_NUMBER=500 SMS_LIMIT_PER_IP=2000
bunx vite --port="$PORT" --host=127.0.0.1 >"$LOG" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
export BASE_URL="http://127.0.0.1:$PORT"
failed=()
for suite in tests/e2e/*.cjs; do
  case "$suite" in *launch.cjs) continue ;; esac
  echo "== $suite"
  if ! timeout 900 node "$suite"; then failed+=("$suite"); fi
done
if [ ${#failed[@]} -gt 0 ]; then
  echo "FAILED: ${failed[*]}"
  exit 1
fi
echo "all browser suites passed"
