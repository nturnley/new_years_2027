#!/usr/bin/env bash
# Starts the helper program the web page needs for the real lights and speakers.
set -e
cd "$(dirname "$0")"
[ -d .venv ] || { uv venv -q -p 3.12 .venv; uv pip install -q -p .venv/bin/python -r requirements.txt; }
exec .venv/bin/python bridge.py
