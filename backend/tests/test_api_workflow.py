import hashlib


def test_alert_lifecycle(client):
    items = client.get("/api/alerts").json()["items"]
    act = lambda i, **b: client.post(f"/api/alerts/{items[i]['id']}/action", json=b)
    assert all(x["summary"] for x in items)
    assert act(0, action="dismiss").status_code == 422
    r = act(0, action="dismiss", reason="Known savings circle").json()
    assert r["status"] == "Dismissed" and r["status_reason"] == "Known savings circle"
    assert act(0, action="reopen").json()["status"] == "New"
    assert act(1, action="review").json()["status"] == "Reviewed"
    assert act(1, action="escalate").json()["status"] == "Escalated"
    c = act(0, action="convert").json()
    assert c["status"] == "Converted"
    inv = client.get(f"/api/investigations/{c['investigation_id']}").json()
    assert inv["account_count"] > 5 and inv["transactions"]
    assert act(0, action="convert").status_code == act(0, action="review").status_code == 409


def test_investigation_persists_and_reports(client):
    accounts = [x["id"] for x in client.get("/api/accounts", params=dict(size=6)).json()["items"]]
    txns = [x["id"] for x in client.get("/api/transactions", params=dict(account=accounts[0])).json()["items"]]
    inv = client.post("/api/investigations", json=dict(title="Case <b>& test", accounts=accounts, transactions=txns)).json()
    url = f"/api/investigations/{inv['id']}"
    client.post(url + "/notes", json=dict(body="First line\n<script>alert(1)</script> ₹50,000"))
    client.patch(url, json=dict(status="Under Review", priority="High"))
    client.put(f"/api/accounts/{accounts[0]}/signals/rapid_onward/review", json=dict(verdict="disputed", rationale="Checked with branch"))
    got = client.get(url).json()
    assert got["status"] == "Under Review" and got["notes"][0]["body"].startswith("First line")
    note = got["notes"][0]["id"]
    assert client.put(f"{url}/notes/{note}", json=dict(body="Edited")).json()["notes"][0]["updated_at"]
    assert {"created", "accounts", "transactions", "note", "status", "priority"} <= {h["kind"] for h in got["history"]}
    assert [e["at"] for e in got["timeline"]] == sorted(e["at"] for e in got["timeline"])
    assert client.delete(f"{url}/transactions/{txns[0]}").json()["transaction_count"] == len(txns) - 1
    assert client.post(url + "/attachments", json=dict(accounts=["NOPE"])).status_code == 422
    assert client.patch(url, json=dict(status="Nonsense")).status_code == 422
    rep = client.post(url + "/report").json()
    pdf = client.get(f"/api/reports/{rep['id']}/download")
    assert pdf.content[:5] == b"%PDF-" and hashlib.sha256(pdf.content).hexdigest() == rep["sha256"] and rep["pages"] >= 3
    empty = client.post("/api/investigations", json=dict(title="Empty case")).json()
    assert client.post(f"/api/investigations/{empty['id']}/report").status_code == 422
    assert client.post("/api/investigations", json=dict(title="  ")).status_code == 422
