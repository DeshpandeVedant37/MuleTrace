#!/bin/sh
# Two processes side by side: analytical engines and API. Library imports dominate the
# run time, so one process per file is slower. Each process has its own temporary database.
cd "$(dirname "$0")" || exit 1
PY=.venv/Scripts/python; [ -x "$PY" ] || PY=.venv/bin/python
logs=$(mktemp -d); fail=0
"$PY" -m pytest -q --tb=short tests/test_engines.py >"$logs/1.log" 2>&1 & a=$!
"$PY" -m pytest -q --tb=short tests/test_api_*.py >"$logs/2.log" 2>&1 & b=$!
wait $a || fail=1; wait $b || fail=1
cat "$logs"/*.log; exit $fail
