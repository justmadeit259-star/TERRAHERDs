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

exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-8000}"
