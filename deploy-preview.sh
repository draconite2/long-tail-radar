#!/usr/bin/env bash
# Rebuild + redeploy the Long Tail Radar preview to Cloudflare Workers.
#   Worker: long-tail-radar (account 86bdf4561c2a429934dae94e80d97e92)
#   URL:    https://long-tail-radar.draconite2.workers.dev
# Steps: run the engine tests (deploy is gated on them), rebuild the
# bundle, upload via the custom.cloudflare helper, then verify the URL.
# workers.dev is already enabled for this worker (do NOT re-run
# subdomain-enable unless the URL starts 404ing).
set -euo pipefail
cd "$(dirname "$0")"

echo "== tests =="
node test-backtest.js | tail -1

echo "== bundle =="
node build-bundle.mjs

echo "== upload =="
python3 "$HOME/workspace/custom-connectors/custom.cloudflare/bin/cf.py" \
  upload 86bdf4561c2a429934dae94e80d97e92 long-tail-radar dist/worker.mjs

echo "== verify =="
for path in / /app.js /backtest.js /index.html; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "https://long-tail-radar.draconite2.workers.dev$path" || echo "curl-failed")
  echo "$path -> $code"
done
echo "Preview: https://long-tail-radar.draconite2.workers.dev"
