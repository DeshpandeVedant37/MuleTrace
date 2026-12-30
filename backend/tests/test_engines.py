"""Analytical functions, tested without the API or database."""
from datetime import datetime, timedelta

import pytest

from app import models as m
from app.dataset_adapters import SyntheticAdapter
from app.intelligence.money_trail_engine import reconstruct
from app.intelligence.pipeline import analyse
from app.intelligence.risk_engine import CAPS, inr
from app.intelligence.settings import DetectionConfig
from app.intelligence.transaction_engine import Txn, build_activity

T0 = datetime(2026, 1, 1, 12)


def tx(i, s, r, amount, minutes, status="Settled"):
    return Txn(str(i), s, r, amount, T0 + timedelta(minutes=minutes), "IMPS", status)


def activity(txns, **cfg):
    kinds = {x: "bank_account" for t in txns for x in (t.sender, t.receiver)}
    return build_activity(txns, kinds, DetectionConfig(**cfg))


BRIEF = [tx(0, "S", "A", 50000, 0), tx(1, "A", "B", 20000, 10), tx(2, "A", "C", 15000, 15), tx(3, "A", "D", 15000, 20),
         tx(4, "B", "E", 18000, 40), tx(5, "C", "E", 12000, 50)]


@pytest.fixture(scope="module")
def world():
    d = SyntheticAdapter().load(anchor=datetime(2026, 12, 30))
    a = analyse(DetectionConfig(), dict(currency="INR"), {x["id"]: m.Account(**x) for x in d.accounts}, {x["id"]: m.Identifier(**x) for x in d.identifiers},
                [(x["account_id"], x["identifier_id"]) for x in d.links],
                [Txn(t["id"], t["sender_id"], t["receiver_id"], t["amount"], t["timestamp"], t["txn_type"], t["status"]) for t in d.transactions])
    return d, a, {g["account_id"]: g for g in d.ground_truth}


# ---- money trail
def test_brief_example_is_reconstructed():
    r = reconstruct(BRIEF, "A")
    assert r["origin_inflow"]["amount"] == 50000
    assert r["summary"]["origin_outflow"] == 50000 and r["summary"]["hops"] == 2 and r["summary"]["transfers"] == 5
    assert {n["id"]: n["role"] for n in r["nodes"]} == {"A": "origin", "B": "intermediate", "C": "intermediate", "D": "destination", "E": "destination"}
    assert r["splits"][0]["parties"] == ["B", "C", "D"] and r["splits"][0]["amount"] == 50000
    assert r["consolidations"][0]["account"] == "E" and r["consolidations"][0]["amount"] == 30000
    assert [e["kind"] for e in r["edges"]] == ["observed"] * 3 + ["continuation"] * 2


def test_mixed_funds_get_a_range_not_a_claim():
    r = reconstruct([tx(1, "A", "B", 1000, 0), tx(2, "X", "B", 1000, 5), tx(3, "B", "C", 1500, 10)], "A")
    e = r["edges"][-1]
    assert (e["low"], e["estimate"], e["high"]) == (500, 750, 1000) and e["kind"] == "inferred"


def test_trail_never_goes_back_in_time_and_conserves_value():
    r = reconstruct([tx(1, "B", "C", 900, 0), tx(2, "A", "B", 1000, 10), tx(3, "B", "D", 600, 20), tx(4, "B", "E", 600, 30)], "A")
    assert [e["txn"].id for e in r["edges"]] == ["2", "3", "4"]
    assert sum(e["estimate"] for e in r["edges"][1:]) == pytest.approx(1000)


def test_long_hold_is_uncertain_and_cycles_terminate():
    r = reconstruct([tx(1, "A", "B", 100, 0), tx(2, "B", "A", 100, 60 * 24 * 10), tx(3, "A", "B", 100, 60 * 24 * 11)], "A")
    assert r["edges"][1]["kind"] == "uncertain" and r["edges"][1]["returns"] and len(r["edges"]) == 3


def test_filters_depth_and_minimum():
    assert reconstruct(BRIEF, "A", depth=1)["summary"]["hops"] == 1
    assert len(reconstruct(BRIEF, "A", min_amount=16000)["edges"]) == 2
    assert reconstruct(BRIEF, "D")["edges"] == []


# ---- rules
def test_rapid_onward_consumes_each_payment_once():
    act = activity([tx(1, "S", "A", 10000, 0), tx(2, "S", "A", 10000, 1), tx(3, "A", "B", 10000, 10)])["A"]
    assert len(act.rapid) == 1 and act.rapid[0]["minutes"] == 10


def test_reversed_transactions_are_ignored():
    assert not activity([tx(1, "S", "A", 10000, 0), tx(2, "A", "B", 10000, 10, "Reversed")])["A"].rapid


def test_split_and_consolidation():
    acts = activity(BRIEF)
    assert acts["A"].splits[0]["receivers"] == 3
    assert acts["E"].consolidations[0]["source"] == "A" and acts["E"].consolidations[0]["senders"] == 2


def test_salaried_colleagues_paying_one_landlord_is_not_consolidation():
    txns = [tx(i, "EMP", f"P{i}", 60000, i) for i in range(5)] + [tx(10 + i, f"P{i}", "LANDLORD", 15000, 60 + i) for i in range(5)]
    assert not activity(txns)["LANDLORD"].consolidations


def test_threshold_changes_detection():
    txns = [tx(i, f"P{i}", "A", 5000, i) for i in range(5)]
    assert activity(txns)["A"].fan_in["senders"] == 5
    assert activity(txns, fan_in_min_senders=6)["A"].fan_in is None


# ---- scoring on the full synthetic ledger
def test_dataset_size_and_determinism(world):
    d, *_ = world
    assert 150 <= len(d.accounts) <= 300 and 500 <= len(d.transactions) <= 1500
    again = SyntheticAdapter().load(anchor=datetime(2026, 12, 30))
    assert again.transactions == d.transactions and again.accounts == d.accounts
    assert all(t["timestamp"] < datetime(2026, 12, 30) for t in d.transactions)


def test_scores_equal_capped_sum_of_signals(world):
    _, a, _ = world
    for r in a.risk.values():
        expected = sum(min(CAPS[c], sum(s["points"] for s in r["signals"] if s["category"] == c)) for c in CAPS)
        assert r["score"] == pytest.approx(expected, abs=0.11) and 0 <= r["score"] <= 100


def test_every_scenario_surfaces_as_its_own_network(world):
    _, a, truth = world
    found = {frozenset(truth[x]["scenario"][:10] for x in n["members"]) for n in a.networks}
    assert found == {frozenset({f"Scenario {i}"}) for i in (1, 2, 3)}


def test_background_accounts_stay_low_and_ambiguous_need_review(world):
    _, a, truth = world
    assert all(a.score(x) < 45 for x, g in truth.items() if g["label"] == "legitimate")
    assert any(a.score(x) >= 30 for x, g in truth.items() if g["label"] == "ambiguous")


def test_signals_cite_real_transactions(world):
    _, a, _ = world
    for account, r in a.risk.items():
        for s in r["signals"]:
            assert all(t in a.txn_by_id for t in s["transactions"])
            assert s["detail"]


def test_indian_grouping():
    assert inr(1234567) == "₹12,34,567" and inr(999) == "₹999" and inr(100000) == "₹1,00,000"
