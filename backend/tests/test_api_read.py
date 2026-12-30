import pytest


def test_requires_login(client):
    from fastapi.testclient import TestClient
    from app.main import app
    anon = TestClient(app)
    for path in ("/api/overview", "/api/alerts", "/api/graph", "/api/settings", "/api/reports"):
        assert anon.get(path).status_code == 401
    assert anon.post("/api/auth/login", json=dict(email="analyst@muletrace.demo", password="wrong")).status_code == 401


def test_overview_is_consistent(client):
    o = client.get("/api/overview").json()
    assert sum(o["bands"].values()) == o["metrics"]["monitored"] == len(o["distribution"])
    assert sum(d["flagged"] for d in o["activity"]) == pytest.approx(o["metrics"]["suspicious_volume"])
    assert len(o["networks"]) == 3


def test_transaction_filters(client):
    get = lambda **p: client.get("/api/transactions", params=p).json()
    everything = get()
    assert everything["total"] > 1000
    r = get(min_amount=50000, max_amount=90000, type="IMPS", sort="amount", order="asc", size=100)
    amounts = [t["amount"] for t in r["items"]]
    assert amounts == sorted(amounts) and all(50000 <= x <= 90000 for x in amounts)
    assert {t["band"] for t in get(band="High")["items"]} == {"High"}
    day = everything["items"][0]["timestamp"][:10]
    assert all(t["timestamp"][:10] == day for t in get(date_from=day, date_to=day)["items"])
    first, second = get(size=10), get(size=10, page=2)
    assert not {t["id"] for t in first["items"]} & {t["id"] for t in second["items"]}
    assert get(q="no such thing")["total"] == 0
    assert client.get("/api/transactions", params=dict(min_amount=5, max_amount=1)).status_code == 422
    assert client.get("/api/transactions", params=dict(date_from="2026-05-02", date_to="2026-05-01")).status_code == 422


def test_account_and_transaction_detail(client):
    top = client.get("/api/accounts").json()["items"][0]
    d = client.get(f"/api/accounts/{top['id']}").json()
    assert d["score"] == top["score"] and d["signals"] and d["alert"]
    t = client.get("/api/transactions", params=dict(account=top["id"], sort="score")).json()["items"][0]
    full = client.get(f"/api/transactions/{t['id']}").json()
    assert sum(p["points"] for p in full["risk_parts"]) == pytest.approx(full["score"], abs=0.2) and full["indicators"]
    assert client.get("/api/accounts/NOPE").status_code == client.get("/api/transactions/NOPE").status_code == 404


def test_graph_scopes(client):
    for scope in ("risk", "all", "network:N-01"):
        g = client.get("/api/graph", params=dict(scope=scope)).json()
        ids = {n["id"] for n in g["nodes"]}
        assert g["nodes"] and all(e["source"] in ids and e["target"] in ids for e in g["edges"])
    assert g["network"]["members"]
    member = g["network"]["members"][0]["id"]
    small, large = (len(client.get("/api/graph", params=dict(scope=f"account:{member}", depth=d)).json()["nodes"]) for d in (1, 2))
    assert small < large
    assert client.get("/api/graph", params=dict(scope="network:N-99")).status_code == 404
    assert client.get("/api/graph", params=dict(scope="junk")).status_code == 422


def test_shortest_path(client):
    n = client.get("/api/networks").json()["items"][0]["members"]
    a, b = n[0]["id"], n[5]["id"]
    p = client.get("/api/graph/path", params=dict(source=a, target=b)).json()
    assert p["found"] and p["path"][0]["id"] == a and p["path"][-1]["id"] == b
    assert client.get("/api/graph/path", params=dict(source=a, target=a)).status_code == 422


def test_trails(client):
    origins = client.get("/api/trails/origins").json()
    assert len(origins) >= 4
    for o in origins:
        t = client.get("/api/trails", params=dict(origin=o["id"], depth=5)).json()
        assert t["edges"] and all(e["low"] - .01 <= e["estimate"] <= e["high"] + .01 <= e["amount"] + .02 for e in t["edges"])
    assert client.get("/api/trails", params=dict(origin="NOPE")).status_code == 404


def test_search_and_notifications(client):
    assert client.get("/api/search", params=dict(q="kestrel")).json()["accounts"][0]["name"] == "Kestrel Overseas Trading"
    assert client.get("/api/search", params=dict(q="DEV-")).json()["identifiers"]
    assert client.get("/api/notifications").json()["unread"] > 0
    client.post("/api/notifications/read")
    assert client.get("/api/notifications").json()["unread"] == 0
