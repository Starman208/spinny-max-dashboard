#!/bin/sh
# Rebuilds everything: raw data -> clean -> validation -> models -> dashboard JSON.
set -e
cd "$(dirname "$0")/.."
PY=.venv/bin/python
$PY data/generate.py
$PY data/clean.py
$PY data/validate.py
$PY data/models.py
$PY data/export.py --source sim
$PY data/check_export.py web/public/data/sim
