"""Investigation report as a typeset A4 document (ReportLab)."""
from __future__ import annotations

import hashlib
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

import networkx as nx
from reportlab.graphics.shapes import Circle, Drawing, Line, Polygon, Rect, String
from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, CondPageBreak, Frame, KeepTogether, PageTemplate, Paragraph, Spacer, Table, TableStyle

from ..config import now_ist
from ..intelligence import graph_engine, money_trail_engine
from ..intelligence.risk_engine import CAPS

FONTS = Path(__file__).resolve().parent.parent / "assets" / "fonts"
for name, file in (("Geist", "Geist-Regular"), ("Geist-Medium", "Geist-Medium"), ("Geist-SemiBold", "Geist-SemiBold"), ("GeistMono", "GeistMono-Regular")):
    pdfmetrics.registerFont(TTFont(name, FONTS / f"{file}.ttf"))
pdfmetrics.registerFontFamily("Geist", normal="Geist", bold="Geist-SemiBold", italic="Geist", boldItalic="Geist-SemiBold")

INK, MUTED, RULE, TINT, ACCENT = map(HexColor, ("#191B1D", "#646A65", "#D9DBD5", "#F3F4F0", "#126F60"))
BAND = {"Critical": HexColor("#A23B39"), "High": HexColor("#B4622F"), "Elevated": HexColor("#A87B2C"), "Low": HexColor("#8B918B")}
WIDTH = A4[0] - 40 * mm


def _style(name, font="Geist", size=9, lead=13, color=INK, **k):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=lead, textColor=color, **k)


BODY = _style("body")
SMALL = _style("small", size=7.6, lead=10.6, color=MUTED)
CELL = _style("cell", size=7.8, lead=10.4)
CELL_R = _style("cellr", size=7.8, lead=10.4, alignment=TA_RIGHT)
MONO = _style("mono", "GeistMono", 7, 10.2)
HEAD = _style("headcell", "Geist-Medium", 7.4, 10, MUTED)
HEAD_R = _style("headcellr", "Geist-Medium", 7.4, 10, MUTED, alignment=TA_RIGHT)
TITLE = _style("title", "Geist-SemiBold", 21, 26)
H1 = _style("h1", "Geist-SemiBold", 13, 17, spaceBefore=16, spaceAfter=6)
H2 = _style("h2", "Geist-SemiBold", 9.6, 13, spaceBefore=8, spaceAfter=3)

when = lambda ts: ts.strftime("%d %b %Y, %H:%M")
P = lambda text, style=BODY: Paragraph(escape(str(text)).replace("\n", "<br/>"), style)


def _table(head: list, rows: list, widths: list[float], right: set[int] = frozenset()) -> Table:
    data = [[P(h, HEAD_R if i in right else HEAD) for i, h in enumerate(head)]]
    data += [[c if not isinstance(c, str) else P(c, CELL_R if i in right else CELL) for i, c in enumerate(r)] for r in rows]
    t = Table(data, colWidths=[w * WIDTH for w in widths], repeatRows=1)
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, 0), 0.8, INK), ("LINEBELOW", (0, 1), (-1, -1), 0.35, RULE),
                           ("LEFTPADDING", (0, 0), (-1, -1), 2), ("RIGHTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 3.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.6)]))
    return t


def _score(value: float, band: str) -> Drawing:
    d = Drawing(76, 10)
    d.add(Rect(0, 3.2, 32, 3.4, fillColor=RULE, strokeColor=None))
    d.add(Rect(0, 3.2, 32 * value / 100, 3.4, fillColor=BAND[band], strokeColor=None))
    d.add(String(36, 2, f"{value:.0f} {band}", fontName="Geist-Medium", fontSize=7, fillColor=INK))
    return d


def _network_figure(a, accounts: list[str]) -> Drawing | None:
    shown = accounts[:30]
    sub = a.graph.subgraph(shown)
    shared = {i: [u for u in users if u in sub] for i, users in a.shared.items()}
    shared = {i: u for i, u in shared.items() if len(u) > 1}
    if not sub.number_of_edges() and not shared:
        return None
    g = nx.Graph(sub.to_undirected())
    for i, users in shared.items():
        g.add_edges_from((i, u) for u in users)
    pos = graph_engine.layout(g, list(g))
    h = 250
    d = Drawing(WIDTH, h)
    d.add(Rect(0, 0, WIDTH, h, fillColor=TINT, strokeColor=None))
    xs, ys = [p[0] for p in pos.values()], [p[1] for p in pos.values()]
    fx = lambda x: 45 + (x - min(xs)) / ((max(xs) - min(xs)) or 1) * (WIDTH - 90)
    fy = lambda y: 26 + (y - min(ys)) / ((max(ys) - min(ys)) or 1) * (h - 52)
    at = {n: (fx(x), fy(y)) for n, (x, y) in pos.items()}
    top = max((e["amount"] for _, _, e in sub.edges(data=True)), default=1)
    for i, users in shared.items():
        for u in users:
            d.add(Line(*at[i], *at[u], strokeColor=ACCENT, strokeWidth=0.6, strokeDashArray=[2, 2]))
    for s, t, e in sub.edges(data=True):
        (x1, y1), (x2, y2) = at[s], at[t]
        length = ((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5 or 1
        ux, uy = (x2 - x1) / length, (y2 - y1) / length
        ex, ey = x2 - ux * 7, y2 - uy * 7
        d.add(Line(x1, y1, ex, ey, strokeColor=HexColor("#8E948E"), strokeWidth=0.5 + 1.8 * (e["amount"] / top) ** 0.5))
        d.add(Polygon([ex + ux * 3, ey + uy * 3, ex - uy * 2, ey + ux * 2, ex + uy * 2, ey - ux * 2], fillColor=HexColor("#6B716C"), strokeColor=None))
    for n, (x, y) in at.items():
        if n in shared:
            d.add(Rect(x - 4, y - 4, 8, 8, fillColor=ACCENT, strokeColor=white, strokeWidth=1))
            label = a.identifiers[n].label
        elif a.accounts[n].kind == "beneficiary":
            d.add(Polygon([x, y + 6, x + 6, y, x, y - 6, x - 6, y], fillColor=INK, strokeColor=white, strokeWidth=1))
            label = a.accounts[n].holder_name
        else:
            d.add(Circle(x, y, 5.5, fillColor=BAND[a.risk[n]["band"]], strokeColor=white, strokeWidth=1))
            label = a.accounts[n].holder_name
        d.add(String(x, y - 14, label[:24], fontName="Geist", fontSize=6, fillColor=INK, textAnchor="middle"))
    return d


def _flow_figure(a, trail: dict) -> Drawing | None:
    """Hop columns with widths proportional to observed transfer value."""
    if not trail["edges"]:
        return None
    level = {n["id"]: n["hop"] for n in trail["nodes"]}
    totals = {n["id"]: max(n["in_amount"], n["out_amount"]) for n in trail["nodes"]}
    columns: dict[int, list[str]] = {}
    for n in sorted(level, key=lambda x: -totals[x]):
        columns.setdefault(level[n], []).append(n)
    h, gap = 210, 12
    scale = min((h - 34 - gap * (len(c) - 1)) / (sum(totals[n] for n in c) or 1) for c in columns.values())
    if scale <= 0:
        return None
    d = Drawing(WIDTH, h)
    d.add(Rect(0, 0, WIDTH, h, fillColor=TINT, strokeColor=None))
    last = max(columns)
    box = {}
    for c, members in columns.items():
        height = sum(totals[n] * scale for n in members) + gap * (len(members) - 1)
        y = h / 2 + height / 2 + 4
        x = 14 + (WIDTH - 112) * c / max(last, 1)
        for n in members:
            size = max(totals[n] * scale, 1.5)
            box[n] = [x, y, size, 0.0, 0.0]
            y -= size + gap
    flows: dict[tuple[str, str], float] = {}
    for e in trail["edges"]:
        t = e["txn"]
        flows[t.sender, t.receiver] = flows.get((t.sender, t.receiver), 0) + t.amount
    for (s, t), amount in sorted(flows.items(), key=lambda kv: -kv[1]):
        if level[t] <= level[s]:
            continue
        w = amount * scale
        y1, y2 = box[s][1] - box[s][4], box[t][1] - box[t][3]
        box[s][4] += w
        box[t][3] += w
        x1, x2 = box[s][0] + 5, box[t][0]
        steps = [i / 16 for i in range(17)]
        ease = lambda k: k * k * (3 - 2 * k)
        top = [(x1 + (x2 - x1) * k, y1 + (y2 - y1) * ease(k)) for k in steps]
        ring = top + [(x, y - w) for x, y in reversed(top)]
        d.add(Polygon([v for p in ring for v in p], fillColor=HexColor("#9DC7BD"), strokeColor=white, strokeWidth=0.4, fillOpacity=0.75))
    for n, (x, y, size, *_rest) in box.items():
        d.add(Rect(x, y - size, 5, size, fillColor=INK if level[n] == 0 else ACCENT, strokeColor=None))
        d.add(String(x + 8, y - size / 2 + 1, a.accounts[n].holder_name[:22], fontName="Geist-Medium", fontSize=6, fillColor=INK))
        d.add(String(x + 8, y - size / 2 - 6, a.money(totals[n]), fontName="Geist", fontSize=5.6, fillColor=MUTED))
    for c in columns:
        d.add(String(14 + (WIDTH - 112) * c / max(last, 1), 7, "Origin" if c == 0 else f"Hop {c}", fontName="Geist-Medium", fontSize=6.4, fillColor=MUTED))
    return d


def pick_origins(a, accounts: list[str], limit: int = 2) -> list[str]:
    split = lambda x: sum(e["amount"] for e in a.acts[x].splits)
    ranked = sorted((x for x in accounts if a.acts[x].outflow), key=lambda x: (split(x), a.score(x), x), reverse=True)
    return ranked[:limit]


def build_report(path: Path, report_id: str, inv: dict, a, reviews: dict, author: str) -> dict:
    created = now_ist()
    synthetic = bool(a.dataset.get("synthetic"))
    marking = "CONFIDENTIAL   Synthetic demonstration data" if synthetic else "CONFIDENTIAL   Investigative working document"
    accounts = [x["id"] for x in inv["accounts"]]
    ids = set(accounts)

    def furniture(canvas, doc):
        canvas.saveState()
        canvas.setFont("Geist-SemiBold", 8)
        canvas.setFillColor(INK)
        canvas.drawString(20 * mm, A4[1] - 13 * mm, "MuleTrace India")
        canvas.setFont("Geist", 7.4)
        canvas.setFillColor(MUTED)
        canvas.drawRightString(A4[0] - 20 * mm, A4[1] - 13 * mm, f"{report_id}   {inv['id']}")
        canvas.setStrokeColor(RULE)
        canvas.setLineWidth(0.5)
        canvas.line(20 * mm, A4[1] - 16 * mm, A4[0] - 20 * mm, A4[1] - 16 * mm)
        canvas.drawString(20 * mm, 11 * mm, marking)
        canvas.drawRightString(A4[0] - 20 * mm, 11 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = BaseDocTemplate(str(path), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=23 * mm, bottomMargin=19 * mm,
                          title=f"{inv['id']} {inv['title']}", author=author, subject="Financial intelligence investigation report")
    doc.addPageTemplates(PageTemplate(frames=[Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, 0, 0, 0, 0)], onPage=furniture))

    s: list = [P("Financial intelligence report", _style("kind", "Geist-Medium", 9, 12, ACCENT)), Spacer(1, 3), P(inv["title"], TITLE), Spacer(1, 8)]
    facts = [("Investigation", inv["id"]), ("Status", inv["status"]), ("Priority", inv["priority"]), ("Prepared by", author),
             ("Prepared on", when(created) + " IST"), ("Data as of", when(a.data_as_of) + " IST" if a.data_as_of else "No data")]
    grid = Table([[P(k, SMALL) for k, _ in facts[:3]], [P(v, _style("f", "Geist-Medium", 9, 12)) for _, v in facts[:3]],
                  [P(k, SMALL) for k, _ in facts[3:]], [P(v, _style("f2", "Geist-Medium", 9, 12)) for _, v in facts[3:]]], colWidths=[WIDTH / 3] * 3)
    grid.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, 0), 1, INK), ("LINEBELOW", (0, -1), (-1, -1), 0.5, RULE), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                              ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, -1), (-1, -1), 7)]))
    s.append(grid)

    # 1 -------------------------------------------------------------- summary
    high = [x for x in inv["accounts"] if x["score"] >= 50]
    networks = sorted({a.network_of[x] for x in accounts if x in a.network_of})
    s += [P("1. Summary", H1)]
    if inv["description"]:
        s += [P(inv["description"]), Spacer(1, 5)]
    line = f"This investigation covers {len(accounts)} account{'s' if len(accounts) != 1 else ''} and {len(inv['transactions'])} attached transaction{'s' if len(inv['transactions']) != 1 else ''} worth {a.money(inv['value'])}. "
    line += f"{len(high)} of the accounts score 50 or more out of 100 for review priority. "
    if networks:
        line += "Members belong to detected network" + ("s " if len(networks) > 1 else " ") + ", ".join(f"{n} ({a.networks_by_id[n]['label'].lower()})" for n in networks) + ". "
    s += [P(line), Spacer(1, 6)]
    box = Table([[P("Scores rank accounts for human review. They are not probabilities and do not establish that any person or business committed an offence.", _style("warn", size=8.6, lead=12))]], colWidths=[WIDTH])
    box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), TINT), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
    s.append(box)

    # 2 ------------------------------------------------------------- accounts
    s.append(P("2. Accounts involved", H1))
    s.append(_table(["Account", "Holder and type", "Risk score", "Received", "Sent", "Active period"], [
        [P(x["id"], MONO), f"{x['name']}\n{x['type']}", _score(x["score"], x["band"]), a.money(x["in_amount"]), a.money(x["out_amount"]),
         f"{x['first_seen'][8:10]}/{x['first_seen'][5:7]} to {x['last_seen'][8:10]}/{x['last_seen'][5:7]}" if x["first_seen"] else "No activity"] for x in inv["accounts"]],
        [.17, .27, .18, .13, .13, .12], {3, 4}))

    # 3 -------------------------------------------------------------- signals
    s.append(P("3. Behavioural signals and supporting evidence", H1))
    s.append(P(f"Points are weight multiplied by strength. Category caps are {CAPS['rule']} for rules, {CAPS['statistical']} for statistics and {CAPS['graph']} for graph indicators.", SMALL))
    detailed = [x for x in accounts if a.risk[x]["signals"]][:15]
    for x in detailed:
        risk = a.risk[x]
        rows = []
        for sig in risk["signals"]:
            text = sig["detail"] + (f" Alternative explanation: {sig['caveat']}" if sig["caveat"] else "")
            review = reviews.get((x, sig["id"]))
            if review:
                text += f"\nAnalyst {review.verdict} this finding" + (f": {review.rationale}" if review.rationale else ".")
            rows.append([sig["title"], sig["category_label"], text, f"{sig['points']:.1f}"])
        s.append(CondPageBreak(90))
        s.append(P(f"{a.accounts[x].holder_name}, {x}: {risk['score']:.0f} of 100, {risk['band']}", H2))
        s.append(_table(["Signal", "Method", "Evidence", "Points"], rows, [.21, .16, .55, .08], {3}))
    if not detailed:
        s.append(P("No signals were raised on the attached accounts."))
    if len([x for x in accounts if a.risk[x]["signals"]]) > 15:
        s.append(P("Only the 15 highest-scoring accounts are detailed here. The rest can be viewed in MuleTrace.", SMALL))

    # 4 -------------------------------------------------------------- network
    figure = _network_figure(a, accounts)
    s += [CondPageBreak(330 if figure else 80), P("4. Network relationships", H1)]
    if figure:
        s.append(KeepTogether([figure, Spacer(1, 3), P("Arrows show observed transfers, with thickness by value. Circles are accounts coloured by risk band, diamonds are beneficiaries, and squares are shared devices or phones."
                                                       + (" Limited to 30 accounts." if len(accounts) > 30 else ""), SMALL)]))
        links = [[a.identifiers[i].label, a.identifiers[i].kind.capitalize(), ", ".join(a.accounts[u].holder_name for u in users if u in ids)]
                 for i, users in a.shared.items() if sum(u in ids for u in users) > 1]
        if links:
            s += [P("Shared identifiers", H2), _table(["Identifier", "Kind", "Accounts"], links, [.2, .12, .68])]
        pairs = sorted((d["amount"], len(d["txns"]), x, y) for x, y, d in a.graph.subgraph(ids).edges(data=True))[::-1][:12]
        if pairs:
            s += [P("Largest relationships by value", H2), _table(["From", "To", "Transfers", "Value"],
                  [[a.accounts[x].holder_name, a.accounts[y].holder_name, str(n), a.money(v)] for v, n, x, y in pairs], [.37, .37, .11, .15], {2, 3})]
    else:
        s.append(P("No direct relationships were observed among the attached accounts."))

    # 5 --------------------------------------------------------------- trails
    s += [CondPageBreak(360 if any(a.acts[x].outflow for x in accounts) else 80), P("5. Reconstructed money trails", H1)]
    any_trail = False
    for origin in pick_origins(a, accounts):
        trail = money_trail_engine.reconstruct(a.txns, origin, 4, rapid_minutes=a.config.rapid_window_minutes, split_min=a.config.split_min_receivers)
        flow = _flow_figure(a, trail)
        if not flow:
            continue
        any_trail = True
        m = trail["summary"]
        text = (f"{a.money(m['origin_outflow'])} left this account and was followed for {m['hops']} hop{'s' if m['hops'] != 1 else ''} across {m['accounts']} accounts and {m['transfers']} transfers. "
                f"{len(trail['splits'])} splitting and {len(trail['consolidations'])} consolidation events were found, and {m['rapid']} transfers left within {a.config.rapid_window_minutes} minutes of a receipt.")
        s += [CondPageBreak(300), P(f"From {a.accounts[origin].holder_name}, {origin}", H2), P(text), Spacer(1, 5), flow, Spacer(1, 5)]
        top = sorted(sorted(trail["edges"], key=lambda e: -e["txn"].amount)[:14], key=lambda e: e["txn"].ts)
        s.append(_table(["Time", "From", "To", "Observed", "Trail share, estimate (range)", "Attribution"], [
            [P(e["txn"].ts.strftime("%d %b %H:%M"), MONO), a.accounts[e["txn"].sender].holder_name, a.accounts[e["txn"].receiver].holder_name, a.money(e["txn"].amount),
             "All" if e["kind"] == "observed" else f"{a.money(e['estimate'])} ({a.money(e['low'])} to {a.money(e['high'])})", money_trail_engine.LABELS[e["kind"]][0]] for e in top],
            [.12, .19, .19, .12, .2, .18], {3, 4}))
        if len(trail["edges"]) > 14:
            s.append(P(f"The 14 largest of {len(trail['edges'])} transfers are listed.", SMALL))
    if not any_trail:
        s.append(P("The attached accounts have no outgoing transfers to follow."))

    # 6 --------------------------------------------------------- transactions
    s += [CondPageBreak(110), P("6. Transaction history", H1)]
    if inv["transactions"]:
        items = sorted((a.txn_by_id[t["id"]] for t in inv["transactions"]), key=lambda t: t.ts)
        listed = items[:120]
        s.append(_table(["Reference", "Time", "From", "To", "Type", "Amount", "Risk"], [
            [P(t.id, MONO), P(t.ts.strftime("%d %b %y %H:%M"), MONO), a.accounts[t.sender].holder_name, a.accounts[t.receiver].holder_name, t.type, a.money(t.amount), f"{a.txn_risk[t.id]['score']:.0f}"]
            for t in listed], [.17, .17, .2, .2, .08, .12, .06], {5, 6}))
        if len(items) > len(listed):
            s.append(P(f"The first {len(listed)} of {len(items)} attached transactions are listed.", SMALL))
    else:
        s.append(P("No individual transactions were attached to this investigation."))

    # 7 ---------------------------------------------------------------- notes
    s += [CondPageBreak(90), P("7. Analyst notes", H1)]
    for n in inv["notes"]:
        stamp = datetime.fromisoformat(n["created_at"])
        s += [P(f"{n['author']}, {when(stamp)}" + (" (edited)" if n["updated_at"] else ""), SMALL), P(n["body"]), Spacer(1, 6)]
    if not inv["notes"]:
        s.append(P("No analyst notes were recorded."))

    # 8 ---------------------------------------------------------- limitations
    s += [CondPageBreak(130), P("8. Limitations and disclaimer", H1)]
    limits = ["Transfers listed as observed come directly from the ledger. Links between money received and money later sent are estimates, because funds in an account mix.",
              "Opening balances and activity outside the available period are unknown, so ranges shown for trail funds describe observed receipts only.",
              "Shared devices, phones, timing and counterparties can have ordinary explanations, including family use, employment and common billing dates.",
              "The Isolation Forest result is relative to the accounts in this dataset. It measures unusualness, not wrongdoing.",
              "Accounts may belong to victims or to people unaware of how their account was used. Findings need corroboration before any adverse action."]
    if synthetic:
        limits.insert(0, "All names, accounts, banks, devices and transactions in this report are synthetic and describe no real person or institution.")
    s += [Paragraph(escape(x), _style("li", leftIndent=10, bulletIndent=0, spaceAfter=3), bulletText="•") for x in limits]
    s += [Spacer(1, 4), P("This document supports an investigation and is not a legal determination, accusation or evidence certificate.", SMALL)]

    doc.build(s)
    content = path.read_bytes()
    return dict(sha256=hashlib.sha256(content).hexdigest(), size_bytes=len(content), pages=doc.page)
