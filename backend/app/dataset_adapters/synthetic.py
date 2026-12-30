"""Coherent synthetic ledger used for the demonstration.

Nothing here describes a real person, bank or account. Banks are fictional,
account numbers carry a SYN prefix and phone numbers are non-dialable.
Generation is deterministic for a given (seed, anchor).
"""
from __future__ import annotations

import random
from datetime import datetime, timedelta

from .base import CanonicalDataset

FIRST = """Aarav Aditi Akash Alia Amit Ananya Anil Anita Arjun Asha Bhavna Charan Deepa Dev Divya Esha Farhan Fatima Gaurav Geeta
Harish Harpreet Imran Irfan Isha Jaya Joseph Karan Kavya Kiran Lakshmi Leela Manish Maria Meera Mohan Nadia Naveen Neha Nikhil
Nisha Omkar Pallavi Pooja Pranav Priya Rahul Rajesh Rekha Ritu Rohan Sameer Sana Sandeep Sara Shalini Shreya Simran Sneha Sunil
Suresh Swati Tanvi Tara Thomas Uma Varun Vidya Vikram Vinod Yash Zoya""".split()
LAST = """Agarwal Ahmed Bhat Bose Chandra Chauhan Cherian Das Desai Dutta Fernandes Ghosh Gill Gupta Hegde Iyer Jain Joshi Kapoor Kaur
Khan Kulkarni Kumar Mathew Mehta Menon Mishra Nair Naidu Pandey Patel Patil Pillai Rao Reddy Roy Saxena Sen Shah Sharma Shetty
Siddiqui Singh Sinha Thakur Thomas Varma Verma Yadav""".split()
BANKS = ["Sahyadri Demo Bank", "Narmada Demo Bank", "Coromandel Demo Bank", "Aravalli Demo Bank", "Deccan Demo Co-op"]
CITIES = ["Mumbai", "Pune", "Delhi", "Bengaluru", "Hyderabad", "Chennai", "Kolkata", "Jaipur", "Lucknow", "Indore", "Kochi", "Ahmedabad"]
MERCHANTS = ["Harvest Lane Grocers", "Metro Mart 24", "Bluebird Pharmacy", "Copper Pot Cafe", "Orbit Electronics", "Pageturner Books",
             "Swiftline Cabs", "Greenleaf Utilities", "Skyreach Broadband", "Saffron Table", "Cityline Fuels", "Loom & Thread",
             "Northstar Insurance", "Everwell Clinic", "Railyard Travel", "Brightwave Mobile"]
BUSINESSES = ["Anvil Hardware Stores", "Kaveri Catering Co", "Lotus Print Works", "Monsoon Garments", "Peepal Tree Interiors",
              "Quarry Road Motors", "Riverbend Foods", "Teakwood Furniture", "Marigold Events", "Sunrise Coaching Centre",
              "Granite & Sons", "Bamboo Grove Nursery"]
EMPLOYERS = ["Lattice Software Pvt Ltd", "Banyan Logistics Ltd", "Indigo Peak Services", "Terrace Hospitality LLP"]
PAYEES = ["Landlord - Hillview Flats", "Landlord - Lakeside PG", "Greenfield School Trust", "Mutual SIP Collect",
          "Housing Society Fund", "Vehicle Loan Collect"]


class SyntheticAdapter:
    key = "synthetic"
    title = "Synthetic demonstration ledger"

    def load(self, stream=None, max_rows: int = 5000, anchor: datetime | None = None, seed: int = 37) -> CanonicalDataset:
        anchor = (anchor or datetime(2026, 12, 30)).replace(hour=0, minute=0, second=0, microsecond=0)
        return _Builder(random.Random(seed), anchor).build()


class _Builder:
    HISTORY_DAYS = 90

    def __init__(self, rng: random.Random, anchor: datetime):
        self.rng, self.anchor = rng, anchor
        self.accounts: list[dict] = []
        self.txns: list[dict] = []
        self.identifiers: dict[str, dict] = {}
        self.links: list[dict] = []
        self.truth: list[dict] = []
        self.used_ids: set[str] = set()
        self.used_names: set[str] = set()
        self.serial = 0

    # ---- primitives
    def _number(self) -> str:
        while True:
            value = f"SYN-{self.rng.randint(1000, 9999)}-{self.rng.randint(1000, 9999)}"
            if value not in self.used_ids:
                self.used_ids.add(value)
                return value

    def _person(self) -> str:
        while True:
            name = f"{self.rng.choice(FIRST)} {self.rng.choice(LAST)}"
            if name not in self.used_names:
                self.used_names.add(name)
                return name

    def account(self, name=None, kind="bank_account", type_="Savings", age_days=None, label="legitimate",
                scenario="Background activity", own_ids=True) -> str:
        account_id = self._number()
        if kind == "merchant":
            account_id = account_id.replace("SYN-", "SYN-M")
        elif kind == "beneficiary":
            account_id = account_id.replace("SYN-", "SYN-B")
        age = age_days if age_days is not None else self.rng.randint(400, 3600)
        self.accounts.append(dict(
            id=account_id, holder_name=name or self._person(), kind=kind, account_type=type_,
            bank=self.rng.choice(BANKS), city=self.rng.choice(CITIES),
            opened_at=self.anchor - timedelta(days=age), is_synthetic=True))
        self.truth.append(dict(account_id=account_id, label=label, scenario=scenario))
        if own_ids and kind == "bank_account":
            self.link(account_id, self.device())
            self.link(account_id, self.phone())
        return account_id

    def device(self) -> str:
        key = f"DEV-{self.rng.randrange(16**6):06X}"
        self.identifiers[key] = dict(id=key, kind="device", label=key, is_synthetic=True)
        return key

    def phone(self) -> str:
        # +91 00000 prefix is deliberately non-dialable.
        label = f"+91 00000 {self.rng.randint(10000, 99999)}"
        key = "PH-" + label[-5:]
        self.identifiers[key] = dict(id=key, kind="phone", label=label, is_synthetic=True)
        return key

    def link(self, account: str, identifier: str) -> None:
        self.links.append(dict(account_id=account, identifier_id=identifier,
                               first_seen=self.anchor - timedelta(days=self.HISTORY_DAYS), last_seen=self.anchor))

    def at(self, days_ago: float, hour: int | None = None, minute: int | None = None) -> datetime:
        """A moment on the day `days_ago` before the anchor (1 = yesterday)."""
        h = hour if hour is not None else self.rng.choices(range(24), [1, 0, 0, 0, 0, 1, 3, 6, 9, 11, 12, 12, 11, 9, 9, 9, 10, 12, 13, 13, 11, 8, 5, 2])[0]
        m = minute if minute is not None else self.rng.randint(0, 59)
        return self.anchor - timedelta(days=days_ago) + timedelta(hours=h, minutes=m, seconds=self.rng.randint(0, 59))

    def pay(self, sender, receiver, amount, when, type_=None, note="", status="Settled") -> datetime:
        amount = round(float(amount), 2)
        if when >= self.anchor:
            when = self.anchor - timedelta(minutes=self.rng.randint(1, 50))
        if type_ is None:
            type_ = "RTGS" if amount >= 200000 else self.rng.choices(["UPI", "IMPS", "NEFT"], [6, 3, 1])[0]
            if type_ == "UPI" and amount > 100000:
                type_ = "IMPS"
        self.txns.append(dict(sender_id=sender, receiver_id=receiver, amount=amount, timestamp=when,
                              txn_type=type_, status=status, narration=note, is_synthetic=True))
        return when

    def rounded(self, low, high, step=100):
        return self.rng.randrange(int(low), int(high) + 1, step)

    # ---- assembly
    def build(self) -> CanonicalDataset:
        self.background()
        self.coordinated_network()
        self.split_and_consolidate()
        self.reference_example()
        self.connected_behaviour()
        self.ambiguous_cases()
        self.txns.sort(key=lambda t: t["timestamp"])
        for i, txn in enumerate(self.txns, 1):
            txn["id"] = f"TXN-{txn['timestamp']:%y%m}-{i:05d}"
        return CanonicalDataset(
            name="Synthetic demonstration ledger", currency="INR", accounts=self.accounts, transactions=self.txns,
            identifiers=list(self.identifiers.values()), links=self.links, ground_truth=self.truth,
            notes=["All accounts, people, banks, devices and phone numbers are synthetic.",
                   "Generated deterministically; not derived from any real Indian banking data."])

    def background(self) -> None:
        rng = self.rng
        self.people = [self.account() for _ in range(128)]
        self.merchants = [self.account(n, "merchant", "Merchant") for n in MERCHANTS]
        self.businesses = [self.account(n, type_="Current") for n in BUSINESSES]
        self.employers = [self.account(n, type_="Current") for n in EMPLOYERS]
        self.payees = [self.account(n, "beneficiary", "Registered beneficiary") for n in PAYEES]

        staff = self.people[:52]
        for i, person in enumerate(staff):
            employer, salary = self.employers[i % 4], self.rounded(28000, 140000, 500)
            for month in range(3):
                self.pay(employer, person, salary, self.at(3 + i % 4 + month * 30, 10), "NEFT", "Salary")
        for person in self.people[:18]:
            payee, amount = rng.choice(self.payees), self.rounded(6000, 26000, 500)
            for month in range(3):
                self.pay(person, payee, amount, self.at(1.0 + month * 30), "UPI", "Standing payment")
        for _ in range(330):
            self.pay(rng.choice(self.people), rng.choice(self.merchants), round(rng.lognormvariate(6.7, 0.9), 2),
                     self.at(rng.randint(1, 88)), rng.choice(["UPI", "UPI", "CARD"]), "Purchase")
        for g in range(0, 128, 8):  # friends pay each other within small circles
            circle = self.people[g:g + 8]
            for _ in range(10):
                a, b = rng.sample(circle, 2)
                self.pay(a, b, self.rounded(200, 9000, 50), self.at(rng.randint(1, 88)), "UPI", "Personal transfer",
                         status=rng.choices(["Settled", "Reversed", "Pending"], [94, 5, 1])[0])
        for business in self.businesses:
            for _ in range(10):
                self.pay(rng.choice(self.people), business, self.rounded(800, 24000, 100), self.at(rng.randint(1, 88)), None, "Invoice payment")
            for _ in range(3):
                self.pay(business, rng.choice(self.businesses + self.merchants[:4]), self.rounded(8000, 60000, 500), self.at(rng.randint(1, 88), rng.randint(10, 17)), "NEFT", "Supplier payment")
        self.txns = [t for t in self.txns if t["sender_id"] != t["receiver_id"]]

    def coordinated_network(self) -> None:
        """Scenario 1: many sources -> intermediaries -> second tier -> common destination."""
        rng, tag = self.rng, "Scenario 1 - Coordinated network"
        mk = lambda **k: self.account(label="suspicious", scenario=tag, own_ids=False, **k)
        tier1 = [mk(age_days=rng.randint(300, 900)) for _ in range(7)]
        tier2 = [mk(age_days=rng.randint(60, 220)) for _ in range(3)]
        hub = mk(name="Kestrel Overseas Trading", type_="Current", age_days=140)
        exit_ = self.account("Offshore Settlement Payee", "beneficiary", "External beneficiary", label="suspicious", scenario=tag)
        dev_a, dev_b, dev_c, ph_a, ph_b = self.device(), self.device(), self.device(), self.phone(), self.phone()
        for i, acc in enumerate(tier1):
            self.link(acc, dev_a if i < 3 else dev_b if i < 5 else self.device())
            self.link(acc, ph_a if i in (2, 3) else self.phone())
        for acc in tier2:
            self.link(acc, dev_c if acc != tier2[2] else self.device())
            self.link(acc, ph_b if acc != tier2[0] else self.phone())
        self.link(hub, dev_c)
        self.link(hub, self.phone())
        for acc in tier1[:4]:  # brief early life, then silence
            self.pay(acc, rng.choice(self.merchants), self.rounded(150, 900, 10), self.at(rng.randint(84, 88)), "UPI", "Purchase")

        sources = self.people[60:92]
        for wave, (day, hour) in enumerate([(12, 21), (8, 22), (5, 23), (2, 20)]):
            start = self.at(day, hour, 5)
            tier2_last = {}
            for i, mule in enumerate(tier1):
                if wave == 0 and i > 3:
                    continue
                t = start + timedelta(minutes=rng.randint(0, 45))
                for src in rng.sample(sources, rng.choice([2, 2, 3])):
                    t += timedelta(minutes=rng.randint(2, 14))
                    amount = self.rounded(18000, 96000, 500)
                    self.pay(src, mule, amount, t, rng.choice(["IMPS", "UPI"]), rng.choice(["Task deposit", "Refund processing", "KYC charge", "Investment"]))
                    forward, left = amount * rng.uniform(0.93, 0.98), None
                    targets = rng.sample(tier2, 2) if rng.random() < 0.55 else [tier2[i % 3]]
                    cut = rng.uniform(0.42, 0.58) if len(targets) == 2 else 1.0
                    for part, target in zip([cut, 1 - cut], targets):
                        out = self.pay(mule, target, round(forward * part, -1), t + timedelta(minutes=rng.randint(5, 34)), "IMPS", "Transfer")
                        tier2_last.setdefault(target, []).append((out, round(forward * part, -1)))
            for target, items in tier2_last.items():
                items.sort()
                for k in range(0, len(items), 4):
                    chunk = items[k:k + 4]
                    self.pay(target, hub, round(sum(a for _, a in chunk) * rng.uniform(0.95, 0.985), -1),
                             chunk[-1][0] + timedelta(minutes=rng.randint(9, 40)), None, "Vendor settlement")
            hub_in = [x for x in self.txns if x["receiver_id"] == hub and x["timestamp"] >= start]
            self.pay(hub, exit_, round(sum(x["amount"] for x in hub_in) * 0.94, -2),
                     max(x["timestamp"] for x in hub_in) + timedelta(minutes=rng.randint(25, 70)), "RTGS", "Trade remittance")

    def split_and_consolidate(self) -> None:
        """Scenario 2: one receiver splits across several accounts that converge again."""
        rng, tag = self.rng, "Scenario 2 - Splitting and consolidation"
        mk = lambda **k: self.account(label="suspicious", scenario=tag, **k)
        origin = mk(name="Halcyon Digital Services", type_="Current", age_days=210)
        spokes = [mk(age_days=rng.randint(90, 700)) for _ in range(7)]
        sink = mk(age_days=120)
        for day, hour in [(19, 11), (11, 14), (4, 12)]:
            t, total = self.at(day, hour, 10), 0
            for src in rng.sample(self.people[92:120], 5):
                amount = self.rounded(42000, 110000, 1000)
                total += amount
                t = self.pay(src, origin, amount, t + timedelta(minutes=rng.randint(6, 30)), "IMPS", "Service advance")
            used = rng.sample(spokes, rng.choice([5, 6, 7]))
            share = total * 0.96 / len(used)
            for spoke in used:
                amount = round(share * rng.uniform(0.94, 1.06), -2)
                t = self.pay(origin, spoke, amount, t + timedelta(minutes=rng.randint(3, 16)), "IMPS", "Commission")
                self.pay(spoke, sink, round(amount * rng.uniform(0.9, 0.97), -2), t + timedelta(minutes=rng.randint(35, 260)), "IMPS", "Repayment")

    def reference_example(self) -> None:
        """The worked 50,000 -> 20/15/15 -> 18/12 example, exact to the rupee."""
        tag = "Scenario 2b - Reference trail"
        src = self.people[121]
        a, b, c, d, e = (self.account(name=self._person(), label="suspicious", scenario=tag, age_days=300) for _ in range(5))
        t = self.at(6, 15, 12)
        self.pay(src, a, 50000, t, "IMPS", "Transfer")
        self.pay(a, b, 20000, t + timedelta(minutes=14), "IMPS", "Transfer")
        self.pay(a, c, 15000, t + timedelta(minutes=19), "IMPS", "Transfer")
        self.pay(a, d, 15000, t + timedelta(minutes=27), "UPI", "Transfer")
        self.pay(b, e, 18000, t + timedelta(minutes=52), "IMPS", "Transfer")
        self.pay(c, e, 12000, t + timedelta(minutes=71), "IMPS", "Transfer")

    def connected_behaviour(self) -> None:
        """Scenario 3: shared identifiers, common counterparties, synchronised timing."""
        rng, tag = self.rng, "Scenario 3 - Connected behaviour"
        mk = lambda **k: self.account(label="suspicious", scenario=tag, own_ids=False, **k)
        group = [mk(age_days=rng.randint(100, 160)) for _ in range(7)]
        targets = [self.account("Pinnacle Gaming Wallet", "beneficiary", "External beneficiary", label="suspicious", scenario=tag),
                   self.account("QuickPlay Topup", "beneficiary", "External beneficiary", label="suspicious", scenario=tag)]
        feeder = mk(name="Zenith Recharge Hub", type_="Current", age_days=150)
        d1, d2, p1 = self.device(), self.device(), self.phone()
        for i, acc in enumerate(group):
            self.link(acc, d1 if i < 4 else d2)
            self.link(acc, p1 if i in (3, 4, 5) else self.phone())
        self.link(feeder, d2)
        self.link(feeder, self.phone())
        for day in (17, 14, 10, 7, 3):
            base = self.at(day, 1, 10)
            for acc in group:
                if rng.random() < 0.15:
                    continue
                t = self.pay(feeder, acc, self.rounded(9500, 10400, 50), base - timedelta(hours=rng.uniform(4, 9)), "UPI", "Wallet load")
                self.pay(acc, targets[day % 2], self.rounded(9000, 9900, 50), base + timedelta(minutes=rng.randint(0, 24)), "UPI", "Top-up")

    def ambiguous_cases(self) -> None:
        """Legitimate explanations that resemble risk patterns; these need a human."""
        rng = self.rng
        mk = lambda name, tag, **k: self.account(name, label="ambiguous", scenario=tag, **k)
        # Savings circle: many-to-one collection, then one large payout.
        organiser = mk(None, "Ambiguous - Savings circle organiser")
        members = self.people[24:36]
        for month in range(3):
            day = 9 + month * 28
            for m in members:
                self.pay(m, organiser, 5000, self.at(day, rng.randint(9, 20)), "UPI", "Monthly savings circle")
            self.pay(organiser, members[month], 58000, self.at(day - 1, 11), "IMPS", "Circle payout")
        # Family sharing one device and phone.
        family = [mk(None, "Ambiguous - Family sharing a device", own_ids=False) for _ in range(3)]
        dev, ph = self.device(), self.phone()
        for f in family:
            self.link(f, dev)
            self.link(f, ph)
            self.pay(self.employers[0], f, self.rounded(30000, 70000, 500), self.at(5, 10), "NEFT", "Salary")
        for _ in range(12):
            a, b = rng.sample(family, 2)
            self.pay(a, b, self.rounded(500, 8000, 100), self.at(rng.randint(1, 80)), "UPI", "Household")
        # Dormant account with one property purchase.
        buyer = mk(None, "Ambiguous - Property purchase")
        t = self.pay(self.people[40], buyer, 450000, self.at(6, 11, 5), "RTGS", "Family contribution")
        self.pay(self.people[41], buyer, 400000, t + timedelta(minutes=20), "RTGS", "Family contribution")
        self.pay(buyer, self.businesses[4], 700000, t + timedelta(minutes=58), "RTGS", "Property booking")
        self.pay(buyer, self.businesses[10], 120000, t + timedelta(minutes=75), "IMPS", "Interior advance")
        self.pay(buyer, self.merchants[12], 21000, t + timedelta(hours=3), "UPI", "Home insurance")
        # Event organiser: collects tickets, pays vendors quickly.
        event = mk("Lanternfest Community Events", "Ambiguous - Event organiser", type_="Current")
        for p in rng.sample(self.people[:60], 18):
            self.pay(p, event, self.rounded(1500, 6000, 500), self.at(rng.choice([15, 16]), rng.randint(10, 21)), "UPI", "Festival passes")
        for vendor in (self.businesses[1], self.businesses[2], self.businesses[8], self.merchants[9]):
            self.pay(event, vendor, self.rounded(9000, 17000, 500), self.at(14, rng.randint(10, 13)), "NEFT", "Vendor payment")
        # Night-shift worker: unusual hours only.
        night = mk(None, "Ambiguous - Night-shift worker")
        for _ in range(14):
            self.pay(night, rng.choice(self.merchants[:7]), self.rounded(120, 1400, 10), self.at(rng.randint(1, 60), rng.choice([0, 1, 2, 3, 23])), "UPI", "Purchase")
        self.pay(self.employers[1], night, 36000, self.at(4, 10), "NEFT", "Salary")
