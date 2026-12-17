#!/bin/sh
# First-run API setup when a frozen harbor-backend binary is not present.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
SRC="$ROOT/backend-src"
DATA="${HARBOR_DATA_DIR:-$HOME/.harbor}"
PY="${HARBOR_PYTHON:-python3}"
mkdir -p "$DATA"
if [ ! -x "$DATA/venv/bin/python" ]; then
  "$PY" -m venv "$DATA/venv"
fi
"$DATA/venv/bin/python" -m pip install -e "$SRC"
echo "Harbor API installed in $DATA/venv"
echo "Start Harbor again. It will launch this virtualenv."
