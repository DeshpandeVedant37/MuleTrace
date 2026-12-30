# MuleTrace India

A financial intelligence workspace for finding accounts that may be acting together as mule networks, following money between them, and recording an investigation. All demo data is synthetic. Scores rank accounts for human review; they are not findings of guilt.

## Run it

Needs Python 3.12+ and Node 20+.

On Windows, `.\start.ps1` installs what is missing and starts both servers. By hand, in two terminals:

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and sign in with `analyst@muletrace.demo` / `MuleTrace@2026` (filled in for you). API documentation is at http://localhost:8000/docs. The database is created and seeded on first start.

Tests: `sh backend/run_tests.sh` (Git Bash), or `python -m pytest` from `backend`. Type check and build: `npm run build` from `frontend`.

## Host it on Render

`Dockerfile` builds one image that serves the web app and the API together, and `render.yaml` describes the service. In Render choose New > Blueprint, connect this repository and enter a private `MULETRACE_DEMO_PASSWORD` of at least 12 characters. The app refuses to start without one. Sign in as `analyst@muletrace.demo`. `render.yaml` sets `MULETRACE_PREFILL_LOGIN=1`, which fills in the login form so anyone with the link can sign in; the password is then public, so do not reuse one. Set it to `0` for a private site.

The free plan has no persistent disk, so investigations, reports and alert decisions are lost on every restart and the demo data is recreated. To keep them, use a paid plan, attach a disk at `/data` and set `MULETRACE_DATA_DIR=/data`. Changing the password variable and restarting replaces the old password and ends existing sessions. Run one instance with one worker. Host synthetic data only.

## Layout

```
backend/app/
  intelligence/        transaction, graph, risk, anomaly, money_trail, alert and investigation engines
    pipeline.py        runs every engine and caches one Analysis
    settings.py        tunable thresholds
  dataset_adapters/    synthetic, MuleTrace CSV, PaySim, IEEE-CIS, Elliptic
  reporting/           PDF reports
  routers/             HTTP endpoints
  models.py seed.py    schema, dataset loading, demo reset
backend/tests/         engine and API tests
frontend/src/
  pages/               one file per screen
  components/          shell, inspectors, tables, pickers
  lib/                 API client, session, formatting, types
```

## How scoring works

`score = min(55, rules) + min(15, statistics) + min(30, graph)`

Every signal contributes a fixed weight multiplied by a strength from 0 to 1 and keeps the transaction IDs behind it. The Isolation Forest is the only machine-learning part and is labelled as such. Weights are in `risk_engine.py`; thresholds can be changed in Settings.

High-risk networks are connected components of accounts at or above the network threshold, joined by transfers or shared identifiers. Elevated accounts that act as parallel conduits are included.

## How trails work

Transfers are observed facts. Once trail money mixes with other receipts, the engine reports a range (the least and most that could be trail money) and a pro-rata estimate, then labels the link as a potential continuation, an inferred relationship or an uncertain attribution. Opening balances are not in the data.

## Datasets

The app works without downloads. Settings > Data loads one source at a time:

| Source | What happens |
| --- | --- |
| MuleTrace CSV | `sender_id, receiver_id, amount, timestamp`, optional `type` |
| PaySim | A connected sample that keeps labelled fraud. Time resolution is one hour |
| IEEE-CIS | Payers are surrogate card profiles and receivers are product groups, so trails stop after one hop |
| Elliptic | Structural graph statistics only. Never mixed into the ledger |

## Extending

Set `MULETRACE_DATABASE_URL` to use PostgreSQL (install a driver first). Graph construction is confined to `graph_engine.py`, which is the place to add a Neo4j source.
