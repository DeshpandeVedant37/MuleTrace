# MuleTrace India

**Follow the money. See the network.**

MuleTrace India helps investigators find groups of suspected mule accounts, follow money between them, and turn what they find into a documented case.

**[Open the live demo](https://muletrace-6mro.onrender.com/)**. The login is filled in, so just click **Sign in**. If the site has been idle, the first load can take about a minute.

> This is a working prototype. Every person, account, bank, device and transaction in it is synthetic. A risk score is a reason to look at an account. It is not a finding of guilt.

![Command Centre showing three connected networks and live totals](docs/images/command-centre.jpg)

**Contents:** [Problem](#the-problem) · [Solution](#our-solution) · [Five-minute tour](#five-minute-tour) · [Features](#features) · [How scoring works](#how-scoring-works) · [How money trails work](#how-money-trails-work) · [Results](#results-on-the-demo-data) · [Architecture](#architecture) · [Run it locally](#run-it-locally) · [Limitations](#limitations)

## The problem

A mule account is an ordinary bank account used to receive stolen money and pass it on. The money is often split across several accounts, moved on quickly, and joined up again before it leaves.

```mermaid
flowchart LR
  V([Victim]) --> A[Mule 1]
  A --> B[Mule 2]
  A --> C[Mule 3]
  A --> D[Mule 4]
  B --> E[Mule 5]
  C --> E
  D --> E
  E --> X([Money leaves])
```

Each account can look normal on its own. The pattern only appears when the accounts are examined together, and checking them one at a time misses it.

## Our solution

MuleTrace looks at accounts, transfers, and shared phones and devices as one connected picture. It answers four questions:

| An investigator asks | MuleTrace shows |
| --- | --- |
| Where should I start? | Networks and alerts ranked by risk |
| Who is connected? | An interactive map of transfers, shared devices and shared phones |
| Why was this account flagged? | Every signal, its points, the transactions behind it, and an innocent explanation to consider |
| Where did the money go? | A hop-by-hop trail that says what is observed and what is estimated |

## Five-minute tour

1. **Sign in** to the [live demo](https://muletrace-6mro.onrender.com/). The Command Centre opens with a plain-English summary.
2. Click **Open the highest-risk network**. Each dot is an account, and larger red dots carry the most risk.
3. Click **Kestrel Overseas Trading**. Its connections light up and its details open on the right.
4. Open **Alerts** and choose the top one. Read **Why this was raised**.
5. Open **Money Trails**, choose **Dev Patil**, and press **Replay** to watch the money split, converge and leave.
6. Click **Add trail to investigation**, open the case and add a note.
7. Click **Generate report** to download the PDF.

Everyone using the live demo shares one account. To start fresh, go to **Settings > Workspace > Reset demo data**.

## Features

### Network Explorer
See accounts linked by transfers, repeated beneficiaries, shared devices and shared phones. Filter by risk, date or type of link, change the layout, expand an account's neighbours, or find the shortest path between two accounts.

![Network Explorer with one account selected and its connections highlighted](docs/images/network-explorer.jpg)

### Explainable risk scores
Each score is broken down by method, with the evidence for every signal. Investigators can support or dispute any finding.

![Account page showing how a score of 95 is made up](docs/images/explainable-score.jpg)

### Money Trails
Follow funds from one account across up to six hops, and replay the transfers in time order. Links are marked as observed, inferred or uncertain.

![Money trail splitting across three accounts and converging on one](docs/images/money-trail.jpg)

### Alerts
Alerts are ranked by risk and explained in a sentence. Escalate one, mark it reviewed, dismiss it with a reason, or convert it to an investigation.

![Alert panel listing the reason and supporting evidence](docs/images/alerts.jpg)

### Transaction Forensics
Search and filter the ledger by account, type, risk, status, amount and date, open any transaction in detail, and export the results to CSV.

![Transaction list filtered to high risk](docs/images/transaction-forensics.jpg)

### Investigations and PDF reports
Collect accounts, transactions, alerts and notes on one timeline, then generate a report with the evidence and its limits stated.

![Investigation page with an evidence timeline and notes](docs/images/investigation.jpg)

![Two pages of a generated PDF report](docs/images/pdf-report.jpg)

### Also included
Adjustable detection thresholds, dataset import, a validation screen, search across the workspace (Ctrl + K), phone-sized layouts and a dark theme.

<details>
<summary>See the dark theme</summary>

![Command Centre in the dark theme](docs/images/dark-theme.jpg)

</details>

## How scoring works

Three independent methods each add points, up to a cap. The total is between 0 and 100.

```
score = min(55, rules) + min(15, statistics) + min(30, graph)
```

Each signal adds `weight x strength`, where strength runs from 0 to 1. The caps stop any one method from deciding a score alone.

| Method | Cap | Signals (maximum points) |
| --- | --- | --- |
| **Rules** | 55 | Rapid onward transfers (18), consolidation from a common source (14), many first-time senders (12), splitting across receivers (12), dormant account became active (9), surge in incoming transfers (8), incoming value passed through (8), activity at unusual hours (6), repeated counterparty (6) |
| **Statistics** | 15 | Unusual behaviour profile from an Isolation Forest (10), peak-day value far above peers (5) |
| **Graph** | 30 | One of several parallel conduits (13), synchronised payments (11), shared device or phone (10), value exchanged with flagged accounts (8), bridge position in the network (5) |

**Worked example:** the top account in the demo scores 95. That is 55 from rules, 10.1 from statistics and 30 from the graph.

| Score | 0 to 24 | 25 to 49 | 50 to 74 | 75 to 100 |
| --- | --- | --- | --- | --- |
| **Priority** | Low | Elevated | High | Critical |

An alert is raised at 45 by default. The Isolation Forest is the only machine-learning component, and it can contribute at most 10 points. Everything else is a readable rule or graph measure.

**Networks** are groups of accounts that score 40 or more and are joined by transfers or shared identifiers. Lower-scoring accounts are included when they act as parallel conduits between the others.

## How money trails work

A transfer is an observed fact. What is uncertain is *whose* money it was once an account has received funds from several places.

For every onward transfer, MuleTrace works out the least and the most that could be trail money, along with a proportional estimate. For example, one transfer of ₹5,41,100 in the demo contains between ₹1,50,638 and ₹1,85,138 of trail money, with a best estimate of ₹1,74,042. Each link is then labelled as observed, a potential continuation, inferred or uncertain.

## Results on the demo data

The demo has 209 accounts and other parties, and more than 1,200 transactions. It includes coordinated networks, ordinary activity, and deliberately ambiguous cases such as a family sharing a device, a night-shift worker and a property purchase.

| Label in the synthetic data | Flagged | Not flagged |
| --- | --- | --- |
| Suspicious | 28 | 5 |
| Ambiguous | 2 | 5 |
| Ordinary | 0 | 144 |

That is 93% precision and 85% recall at the default settings. "Flagged" means the account raised an alert or belongs to a detected network.

**These figures do not predict real-world accuracy.** We designed the rules and the synthetic scenarios together, so they only show that the engine works as intended. The five missed accounts are a small single-payment trail that stays below the alert threshold, which shows that a one-off split can go unnoticed. You can see the same figures in **Settings > Validation**.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React and TypeScript app]
  end
  subgraph Server[FastAPI server]
    API[REST API] --> P[Analysis pipeline]
    P --> R[Rules]
    P --> S[Statistics]
    P --> G[Graph analysis]
    R --> SC[Risk scores]
    S --> SC
    G --> SC
    SC --> AL[Alerts and networks]
    API --> T[Money trails]
    API --> PDF[PDF reports]
  end
  UI <--> API
  API <--> DB[(SQLite)]
```

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, Framer Motion, React Router, Cytoscape.js, Recharts |
| Backend | Python, FastAPI, SQLAlchemy, Pandas, NumPy |
| Analysis | NetworkX, scikit-learn (Isolation Forest) |
| Storage and reports | SQLite, ReportLab |
| Hosting | Docker, Render |

<details>
<summary>Project structure</summary>

```
backend/
  app/
    intelligence/        transaction, graph, anomaly, risk, money trail, alert and investigation engines
      pipeline.py        runs every engine and caches the result
      settings.py        adjustable thresholds
    dataset_adapters/    synthetic, MuleTrace CSV, PaySim, IEEE-CIS, Elliptic
    reporting/           PDF reports
    routers/             API endpoints
    models.py, seed.py   database tables, data loading, demo reset
  tests/                 engine and API tests
frontend/src/
  pages/                 one file per screen
  components/            shared interface parts
  lib/                   API client, session, formatting, types
Dockerfile, render.yaml  hosting
```

</details>

## Run it locally

You need **Python 3.12** and **Node.js 20 or newer**.

**Windows, one step:** `.\start.ps1` installs what is missing and starts both servers.

**By hand**, in two terminals opened in the project folder:

```powershell
# Terminal 1: API
cd backend
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

```powershell
# Terminal 2: web app
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and click **Sign in**. The local login is `analyst@muletrace.demo` with the password `MuleTrace@2026`. The database is created and filled on first start. API documentation is at http://localhost:8000/docs.

**Tests:** run `python -m pytest` in `backend`, using the virtual environment (35 tests covering the engines, API and hosting). Run `npm run build` in `frontend` for the type check and production build.

<details>
<summary>Host it on Render</summary>

`Dockerfile` builds one image that serves the web app and the API together, and `render.yaml` describes the service.

1. In Render, choose **New > Blueprint** and connect this repository.
2. Enter a `MULETRACE_DEMO_PASSWORD` of at least 12 characters. The app refuses to start without one.
3. Deploy, then sign in as `analyst@muletrace.demo`.

| Variable | Purpose |
| --- | --- |
| `MULETRACE_DEMO_PASSWORD` | Login password. Changing it ends existing sessions after a restart |
| `MULETRACE_PREFILL_LOGIN` | `1` fills in the login form, which makes the password public, so never reuse one. Use `0` for a private site |
| `MULETRACE_DATA_DIR` | Where the database and reports are stored. Point it at a persistent disk to keep them |

The free plan has no persistent disk, so cases, reports and alert decisions are lost on each restart and the demo data is recreated. Run one instance with one worker, and host synthetic data only.

</details>

<details>
<summary>Load another dataset</summary>

**Settings > Data** loads one source at a time.

| Source | What happens |
| --- | --- |
| MuleTrace CSV | Needs `sender_id, receiver_id, amount, timestamp`; `type` is optional |
| PaySim | Loads a connected sample that keeps labelled fraud. Times are accurate to one hour |
| IEEE-CIS | Has no account identities, so payers are stand-in card profiles and trails stop after one hop |
| Elliptic | Graph statistics only. It is never mixed into the ledger |

These importers have been tested with small hand-made files, not the full public datasets.

</details>

## Limitations

- **Not proven on real data.** All results come from synthetic data that we designed.
- **Traced amounts are estimates,** because opening balances are not in the data.
- **Prototype scale.** There is one shared demo user, and the whole analysis is recalculated after each data or settings change.
- **Not ready for real customer data.** That would need individual user accounts, access controls, audit logging and a security review.

## Responsible use

MuleTrace supports an investigator's judgement and does not replace it. Each signal comes with an innocent explanation to consider, findings can be disputed, uncertainty is labelled, and no account is blocked or reported automatically.

## What comes next

- Test and calibrate with a bank or public agency on properly governed data
- Individual users, roles and an audit trail
- PostgreSQL and a dedicated graph database for larger volumes
- Near real-time scoring as transactions arrive
