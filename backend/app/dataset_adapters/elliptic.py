"""Elliptic: a graph of Bitcoin transactions, analysed structurally only.

Nodes are transactions, not accounts, and amounts are not published. Mapping this to
bank accounts would be false, so it is never loaded into the ledger.
"""
from __future__ import annotations

import networkx as nx
import pandas as pd

from .tabular import _read


class EllipticAdapter:
    key, title = "elliptic", "Elliptic"

    def analyse(self, edges_stream, classes_stream=None, max_edges: int = 250_000) -> dict:
        edges = _read(edges_stream, ["txId1", "txId2"], max_edges, "Elliptic edgelist")
        g = nx.from_pandas_edgelist(edges, "txId1", "txId2", create_using=nx.DiGraph)
        components = sorted((len(c) for c in nx.weakly_connected_components(g)), reverse=True)
        result = dict(
            nodes=g.number_of_nodes(), edges=g.number_of_edges(), components=len(components), largest_component=components[0],
            density=nx.density(g), max_in_degree=max(d for _, d in g.in_degree()), max_out_degree=max(d for _, d in g.out_degree()),
            longest_chain=len(nx.dag_longest_path(g)) if nx.is_directed_acyclic_graph(g) and len(g) < 300_000 else None,
            notes=["Nodes are Bitcoin transactions, not bank accounts. Results are structural only and are not added to the ledger."])
        if classes_stream is not None:
            table = _read(classes_stream, ["txId", "class"], 1_000_000, "Elliptic classes")
            label = dict(zip(table["txId"], table["class"].astype(str)))
            illicit = [n for n in g if label.get(n) == "1"]
            flows = [(a, b) for a, b in g.edges if label.get(a) == "1"]
            sub = g.subgraph(illicit)
            result.update(
                illicit=len(illicit), licit=sum(label.get(n) == "2" for n in g), unknown=sum(label.get(n, "unknown") == "unknown" for n in g),
                illicit_clusters=sum(len(c) >= 3 for c in nx.weakly_connected_components(sub)) if illicit else 0,
                illicit_to_illicit=round(sum(label.get(b) == "1" for _, b in flows) / len(flows), 4) if flows else None)
        return result
