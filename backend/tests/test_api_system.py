import io


def upload(client, source, text, secondary=None, **data):
    files = dict(file=("f.csv", io.BytesIO(text.encode())))
    if secondary:
        files["secondary"] = ("s.csv", io.BytesIO(secondary.encode()))
    return client.post("/api/datasets/import", data=dict(source=source, **data), files=files)


def test_new_transaction_changes_graph_and_scores(client):
    ids = [x["id"] for x in client.get("/api/accounts", params=dict(band="Low", kind="bank_account", size=100)).json()["items"]]
    a, b = ids[-1], ids[-30]
    scope = dict(scope=f"account:{a}")
    before = {e["id"] for e in client.get("/api/graph", params=scope).json()["edges"]}
    r = client.post("/api/transactions", json=dict(sender_id=a, receiver_id=b, amount=75000))
    assert r.status_code == 201
    after = {e["id"] for e in client.get("/api/graph", params=scope).json()["edges"]}
    assert f"{a}>{b}" in after and f"{a}>{b}" not in before
    assert client.post("/api/transactions", json=dict(sender_id=a, receiver_id=a, amount=5)).status_code == 422
    assert client.post("/api/transactions", json=dict(sender_id=a, receiver_id=b, amount=-5)).status_code == 422
    assert client.post("/api/transactions", json=dict(sender_id=a, receiver_id=b, amount=5, timestamp="2099-01-01T00:00:00Z")).status_code == 422


def test_thresholds_recalculate_and_decisions_survive(client):
    s = client.get("/api/settings").json()
    cfg = {d["key"]: d["value"] for d in s["detection"]}
    alerts = client.get("/api/alerts").json()
    top = alerts["items"][0]["id"]
    client.post(f"/api/alerts/{top}/action", json=dict(action="review"))
    assert client.put("/api/settings/detection", json={**cfg, "alert_threshold": 70}).status_code == 200
    fewer = client.get("/api/alerts").json()
    assert fewer["total"] < alerts["total"] and fewer["counts"]["Reviewed"] == 1
    assert client.put("/api/settings/detection", json={**cfg, "alert_threshold": 999}).status_code == 422


def test_validation(client):
    client.post("/api/demo/reset")
    v = client.get("/api/validation").json()
    assert v["available"] and v["recall"] > 0.7 and v["precision"] > 0.8 and len(v["scenarios"]) >= 8


def test_dataset_adapters(client):
    paysim = "step,type,amount,nameOrig,oldbalanceOrg,newbalanceOrig,nameDest,oldbalanceDest,newbalanceDest,isFraud,isFlaggedFraud\n"
    paysim += "".join(f"{i // 4 + 1},{'CASH_IN' if i % 5 == 0 else 'TRANSFER'},{1000 + i},C{i},0,0,CDEST{i % 6},0,0,{int(i % 9 == 0)},0\n" for i in range(120))
    r = upload(client, "paysim", paysim)
    assert r.status_code == 200 and r.json()["transactions"] == 120
    assert client.get("/api/overview").json()["dataset"]["currency"] == "units"
    assert client.get("/api/validation").json()["available"]
    ieee = "TransactionID,isFraud,TransactionDT,TransactionAmt,ProductCD,card1,card2,addr1\n" + "".join(f"{i},{i % 2},{86400 + i * 60},{20 + i},W,{100 + i % 7},,{300.0}\n" for i in range(60))
    assert upload(client, "ieee_cis", ieee, "TransactionID,DeviceType\n3,mobile\n").json()["transactions"] == 60
    e = upload(client, "elliptic", "txId1,txId2\n1,2\n2,3\n3,4\n9,10\n", "txId,class\n1,1\n2,1\n3,1\n4,2\n9,unknown\n10,2\n").json()["result"]
    assert (e["nodes"], e["components"], e["illicit"], e["illicit_clusters"], e["longest_chain"]) == (6, 2, 3, 1, 4)
    csv = "sender_id,receiver_id,amount,timestamp\nA,B,500,2026-01-01T10:00:00\nB,C,480,2026-01-01T10:20:00\nA,A,5,2026-01-01\nX,Y,bad,2026-01-01\n"
    assert upload(client, "csv", csv).json()["transactions"] == 2
    bad = upload(client, "paysim", "a,b\n1,2\n")
    assert bad.status_code == 422 and "Missing columns" in bad.json()["detail"]
    assert client.get("/api/overview").json()["metrics"]["transactions"] == 2  # a failed import leaves the ledger alone
    assert client.get("/api/overview").status_code == 200
    assert client.post("/api/demo/reset").json()["networks"] == 3
