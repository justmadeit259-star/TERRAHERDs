#!/usr/bin/env sh
# Production entrypoint for Docker / Render / Railway / any $PORT-based host.
set -eu

cd "$(dirname "$0")/.."
export PYTHONPATH="src${PYTHONPATH:+:$PYTHONPATH}"

# Model artifacts are gitignored; train once if the host did not train at build.
if [ ! -f artifacts/model.joblib ]; then
  echo "Model artifact missing - training now..."
  python -m cropwise.train
fi

# --no-proxy-headers: this app's own cropwise.logging_config.client_ip()
# decides, via CROPWISE_TRUST_PROXY, whether X-Forwarded-For is honoured.
# uvicorn's own default (trusting it from loopback) would silently override
# that decision by rewriting the detected client address, which lets a
# request from localhost spoof its way past per-IP rate limits and lockouts.
exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-8000}" --no-proxy-headers
