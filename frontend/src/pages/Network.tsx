import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from "cytoscape";
import dagre from "cytoscape-dagre";
import fcose from "cytoscape-fcose";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronUp, Crosshair, Maximize2, Minus, Plus, Route, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, query, send, useApi } from "../lib/api";
import { brief, day, kindLabel, money, plural, stamp } from "../lib/format";
import { useSession } from "../lib/session";
import type { AccountDetail, GEdge, GNode, GraphData, Network, Party } from "../lib/types";
import { cx, Empty, Facts, Failure, Flow, Inspector, PartyCell, Rows, Score, Segmented, Switch, useToast } from "../components/ui";
import { AccountPicker } from "../components/AccountPicker";
import { useWorkbench } from "../components/Workbench";

cytoscape.use(fcose);
cytoscape.use(dagre);

type LayoutName = "force" | "hierarchy" | "circle";
type Colour = "risk" | "cluster";
const RELATIONS: [string, string, string][] = [
  ["transfer", "Transfers", "solid"], ["repeated_beneficiary", "Repeated beneficiary", "double"], ["shared_device", "Shared device", "dashed"],
  ["shared_phone", "Shared phone", "dotted"], ["synchronised", "Synchronised payments", "wave"], ["common_counterparty", "Common counterparties", "thin"],
];
const NAV_W = 86;

const glyph = (path: string, stroke: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`)}`;
const DEVICE = '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>';
const PHONE = '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>';
const SHOP = '<path d="M4 9.5 5.5 4h13L20 9.5M5 10v10h14V10M4 9.5a2.6 2.6 0 0 0 5.3 0 2.6 2.6 0 0 0 5.4 0 2.6 2.6 0 0 0 5.3 0"/>';

function sheet(): StylesheetJson {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(`--${n}`).trim();
  const [ink, surface, canvas, accent, muted, line] = ["ink", "surface", "canvas", "accent", "muted", "line"].map(v);
  const bands = { Low: v("low"), Elevated: v("elevated"), High: v("high"), Critical: v("critical") };
  return [
    { selector: "node", style: {
      width: "data(size)", height: "data(size)", label: "data(label)", color: ink, "font-family": "Geist Variable, sans-serif", "font-size": 10.5, "font-weight": 500, "text-valign": "bottom", "text-margin-y": 5,
      "text-background-color": canvas, "text-background-opacity": 0.82, "text-background-padding": "2px", "text-background-shape": "roundrectangle", "min-zoomed-font-size": 7,
      "background-color": bands.Low, "border-width": 2.5, "border-color": surface, "underlay-color": bands.Low, "underlay-opacity": 0, "underlay-padding": 5, "underlay-shape": "ellipse",
      "transition-property": "opacity, underlay-opacity, border-color", "transition-duration": 180 } },
    ...Object.entries(bands).map(([b, c]) => ({ selector: `node[kind="bank_account"][band="${b}"]`, style: { "background-color": c, "underlay-color": c, "underlay-opacity": b === "Critical" ? 0.16 : b === "High" ? 0.12 : 0 } })),
    { selector: 'node[score >= 25], node[kind="beneficiary"]', style: { "font-size": 15.5, "font-weight": 600, "min-zoomed-font-size": 5.5, "text-margin-y": 6, "z-index": 5 } },
    { selector: 'node[kind="beneficiary"]', style: { shape: "diamond", "background-color": ink } },
    { selector: 'node[kind="merchant"]', style: { shape: "round-rectangle", "background-color": surface, "border-color": muted, "border-width": 1.5, "background-image": glyph(SHOP, muted), "background-width": "60%", "background-height": "60%" } },
    { selector: 'node[kind="device"], node[kind="phone"]', style: { shape: "round-rectangle", "background-color": surface, "border-color": accent, "border-width": 1.8, "font-size": 9, "font-family": "Geist Mono Variable, monospace", color: muted, "background-width": "64%", "background-height": "64%" } },
    { selector: 'node[kind="device"]', style: { "background-image": glyph(DEVICE, accent) } },
    { selector: 'node[kind="phone"]', style: { "background-image": glyph(PHONE, accent) } },
    { selector: "node[cluster]", style: { "background-color": "data(cluster)", "underlay-color": "data(cluster)", "underlay-opacity": 0.12 } },
    { selector: "node[?collapsed]", style: { "border-style": "double", "border-width": 6, "border-color": ink } },
    { selector: "edge", style: { "curve-style": "bezier", "control-point-step-size": 34, width: 1.2, "line-color": muted, "line-opacity": 0.55, "target-arrow-color": muted, "arrow-scale": 0.8, "font-family": "Geist Variable, sans-serif", "font-size": 9.5, color: ink,
      "text-background-color": canvas, "text-background-opacity": 0.92, "text-background-padding": "2.5px", "text-background-shape": "roundrectangle", "text-wrap": "wrap", "min-zoomed-font-size": 6.5, "transition-property": "opacity, line-color", "transition-duration": 180 } },
    { selector: 'edge[relation="transfer"], edge[relation="repeated_beneficiary"]', style: { width: "data(width)", "target-arrow-shape": "triangle" } },
    { selector: "edge[?hot]", style: { "line-color": bands.High, "target-arrow-color": bands.High, "line-opacity": 0.7 } },
    { selector: 'edge[relation="repeated_beneficiary"]', style: { "line-style": "solid", "line-outline-width": 1.5, "line-outline-color": line } },
    { selector: 'edge[relation^="shared_"]', style: { "line-color": accent, "line-style": "dashed", "line-dash-pattern": [6, 4], width: 1.6, "line-opacity": 0.9 } },
    { selector: 'edge[relation="shared_phone"]', style: { "line-dash-pattern": [1.5, 4], "line-cap": "round", width: 2.2 } },
    { selector: 'edge[relation="synchronised"]', style: { "line-color": bands.Elevated, "line-style": "dashed", "line-dash-pattern": [10, 3, 2, 3], width: 1.3 } },
    { selector: 'edge[relation="common_counterparty"]', style: { "line-color": muted, "line-style": "dotted", width: 0.9 } },
    { selector: "edge[amount]", style: { label: "data(amount)", "font-size": 13, "min-zoomed-font-size": 5 } },
    { selector: ".dim", style: { opacity: 0.1, "text-opacity": 0 } },
    { selector: ".gone", style: { display: "none" } },
    { selector: "node.near", style: { "border-color": ink, "border-width": 1.5 } },
    { selector: "node.path", style: { "border-color": accent, "border-width": 4 } },
    { selector: "edge.path", style: { "line-color": accent, "target-arrow-color": accent, "line-opacity": 1, width: 3.5 } },
    { selector: "node:selected", style: { "border-color": ink, "border-width": 3.5, "underlay-opacity": 0.3, "underlay-padding": 10 } },
    { selector: "edge:selected", style: { "line-color": ink, "target-arrow-color": ink, "line-opacity": 1, "z-index": 20 } },
    { selector: "node:active, edge:active", style: { "overlay-opacity": 0 } },
  ] as unknown as StylesheetJson;
}

/** Lays out only what is visible. Returns when positions are final. */
function arrange(c: Core, name: LayoutName, done: () => void) {
  const live = c.elements().not(".gone");
  const identifiers = live.nodes('[kind="device"], [kind="phone"]');
  let eles = live, options: object;
  if (name === "force") {
    options = { name: "fcose", randomize: false, quality: "proof", animate: true, animationDuration: 600, nodeRepulsion: 45000, nodeSeparation: 110, gravity: 0.22, numIter: 3500, packComponents: true, nodeDimensionsIncludeLabels: true, fit: false,
      idealEdgeLength: (e: cytoscape.EdgeSingular) => (e.data("relation").startsWith("shared_") ? 105 : 165), edgeElasticity: () => 0.3 };
  } else if (name === "hierarchy") {
    // Money only: identifiers have no direction, so they are set beneath the accounts that use them.
    eles = live.not(identifiers).filter((e) => e.isNode() || !!e.data("money")) as cytoscape.CollectionReturnValue;
    options = { name: "dagre", rankDir: "LR", nodeSep: 12, rankSep: 210, animate: false, nodeDimensionsIncludeLabels: true, fit: false };
  } else options = { name: "concentric", concentric: (x: cytoscape.NodeSingular) => ({ Critical: 4, High: 3, Elevated: 2, Low: 1 })[x.data("band") as string] ?? 1, levelWidth: () => 1, minNodeSpacing: 40, animate: true, animationDuration: 500, fit: false };
  const l = eles.layout(options as cytoscape.LayoutOptions);
  l.one("layoutstop", () => {
    if (name === "hierarchy" && identifiers.length) {
      const box = eles.nodes().boundingBox({});
      const placed = identifiers.map((n) => { const u = n.neighborhood().nodes(); return { n, x: u.map((k) => k.position().x).reduce((a, b) => a + b, 0) / (u.length || 1) }; }).sort((a, b) => a.x - b.x);
      let x = -Infinity;
      placed.forEach((p) => { x = Math.max(p.x, x + 120); p.n.position({ x, y: box.y2 + 80 }); });
    }
    done();
  });
  l.run();
}

/** Date brush over the transfers in view, with a histogram so quiet and busy periods are visible. */
function PeriodBrush({ edges, range, onChange }: { edges: GEdge[]; range: [number, number] | null; onChange: (r: [number, number] | null) => void }) {
  const DAY = 864e5, OFFSET = 19800000;
  const days = useMemo(() => {
    const all = edges.flatMap((e) => e.txns.map((t) => [Math.floor((+new Date(t.ts) + OFFSET) / DAY), t.score] as const));
    if (!all.length) return null;
    const first = Math.min(...all.map((x) => x[0])), last = Math.max(...all.map((x) => x[0]));
    const bins = Array.from({ length: last - first + 1 }, () => [0, 0]);
    for (const [d, s] of all) bins[d - first][s >= 50 ? 1 : 0]++;
    return { first, bins, max: Math.max(...bins.map((b) => b[0] + b[1])) };
  }, [edges]);
  if (!days || days.bins.length < 2) return null;
  const n = days.bins.length - 1;
  const [a, b] = range ? [range[0] - days.first, range[1] - days.first] : [0, n];
  const label = (i: number) => day(new Date((days.first + i) * DAY).toISOString());
  const set = (x: number, y: number) => onChange(x <= 0 && y >= n ? null : [x + days.first, y + days.first]);
  return (
    <div className="flex items-end gap-3">
      <span className="num w-[48px] shrink-0 pb-0.5 text-[12px]">{label(a)}</span>
      <div className="relative h-[42px] flex-1">
        <div className="flex h-[30px] items-end gap-px">{days.bins.map(([x, y], i) => (
          <div key={i} className="flex flex-1 flex-col justify-end transition-opacity" style={{ opacity: i >= a && i <= b ? 1 : 0.22 }} title={`${label(i)}: ${plural(x + y, "transfer")}`}>
            {!!y && <i style={{ height: Math.max(2, (y / days.max) * 28), background: "var(--high)" }} />}{!!x && <i style={{ height: Math.max(2, (x / days.max) * 28), background: "var(--low)" }} />}
          </div>))}</div>
        <div className="absolute bottom-[5px] h-[3px] w-full rounded-full bg-[color-mix(in_srgb,var(--ink)_14%,transparent)]"><i className="absolute h-full rounded-full bg-ink" style={{ left: `${(a / n) * 100}%`, right: `${100 - (b / n) * 100}%` }} /></div>
        <input type="range" className="brush" aria-label="Period start" min={0} max={n} value={a} onChange={(e) => set(Math.min(+e.target.value, b), b)} />
        <input type="range" className="brush" aria-label="Period end" min={0} max={n} value={b} onChange={(e) => set(a, Math.max(+e.target.value, a))} />
      </div>
      <span className="num w-[48px] shrink-0 pb-0.5 text-right text-[12px]">{label(b)}</span>
      <button className="btn btn-quiet btn-sm" disabled={!range} onClick={() => onChange(null)}>All dates</button>
    </div>
  );
}

type Selection = { type: "node"; id: string } | { type: "edge"; id: string } | null;

export default function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const { data: list } = useApi<{ items: Network[]; stats: Record<string, number> }>("/networks");
  const scope = params.get("scope") ?? "risk";
  const [sources, setSources] = useState(true);
  const { data, error, loading, reload } = useApi<GraphData>(`/graph${query({ scope, sources, depth: scope.startsWith("account:") ? 1 : undefined })}`);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [relations, setRelations] = useState<Set<string>>(new Set(["transfer", "repeated_beneficiary", "shared_device", "shared_phone"]));
  const [minRisk, setMinRisk] = useState(0);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [layout, setLayout] = useState<LayoutName>("force");
  const [colour, setColour] = useState<Colour>("risk");
  const [amounts, setAmounts] = useState(false);
  const [selected, setSelected] = useState<Selection>(null);
  const [collapsed, setCollapsed] = useState<Record<string, string[]>>({});
  const [path, setPath] = useState<{ nodes: Party[]; directed: boolean } | null>(null);
  const [ends, setEnds] = useState<[Party | null, Party | null]>([null, null]);
  const [pathOpen, setPathOpen] = useState(false);
  const [panel, setPanel] = useState(() => window.innerWidth > 820);
  const [find, setFind] = useState("");
  const holder = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const drawn = useRef("");
  const { theme } = useSession();
  const toast = useToast();
  const { txn, openTxn, closeTxn, investigate } = useWorkbench();
  const panelRef = useRef(panel);
  panelRef.current = panel;

  useEffect(() => { if (data) { setGraph(data); setCollapsed({}); setSelected(null); setRange(null); setPath(null); drawn.current = ""; } }, [data]);
  useEffect(() => { if (selected) closeTxn(); }, [selected, closeTxn]);

  /** Fit into the part of the canvas that no panel covers. */
  const fit = useCallback((eles?: cytoscape.CollectionReturnValue, inspector = false, instant = false) => {
    const c = cy.current;
    if (!c) return;
    const target = (eles ?? c.elements()).not(".gone");
    if (!target.length || c.height() < 200) return;
    const box = target.boundingBox({ includeLabels: true });
    const wide = c.width() > 820;
    const left = wide ? NAV_W + (panelRef.current ? 290 : 20) : 20, right = wide && inspector ? 420 : 40, top = 84, bottom = 110;
    const w = c.width() - left - right, h = c.height() - top - bottom;
    const zoom = Math.min(1.35, Math.max(0.12, Math.min(w / box.w, h / box.h)));
    const pan = { x: left + (w - box.w * zoom) / 2 - box.x1 * zoom, y: top + (h - box.h * zoom) / 2 - box.y1 * zoom };
    if (instant) c.viewport({ zoom, pan });
    else c.animate({ zoom, pan }, { duration: 380, easing: "ease-out-cubic" });
  }, []);

  useEffect(() => {
    const c = cytoscape({ container: holder.current!, minZoom: 0.1, maxZoom: 3.5, wheelSensitivity: 0.25, boxSelectionEnabled: false });
    c.on("tap", "node", (e) => setSelected({ type: "node", id: e.target.id() }));
    c.on("tap", "edge", (e) => setSelected({ type: "edge", id: e.target.id() }));
    c.on("tap", (e) => { if (e.target === c) setSelected(null); });
    c.on("mouseover", "node, edge", () => { holder.current!.style.cursor = "pointer"; });
    c.on("mouseout", "node, edge", () => { holder.current!.style.cursor = ""; });
    cy.current = c;
    (window as unknown as { __cy: Core }).__cy = c;
    const size = new ResizeObserver(() => c.resize());
    size.observe(holder.current!);
    return () => { size.disconnect(); c.destroy(); cy.current = null; drawn.current = ""; };
  }, []);
  useEffect(() => { cy.current?.style(sheet()); }, [theme]);

  const hidden = useMemo(() => new Set(Object.values(collapsed).flat()), [collapsed]);
  const inRange = useCallback((ts: string) => { if (!range) return true; const d = Math.floor((+new Date(ts) + 19800000) / 864e5); return d >= range[0] && d <= range[1]; }, [range]);
  const clusters = useMemo(() => {
    const count = new Map<number, number>();
    graph?.nodes.forEach((n) => n.community !== null && n.kind !== "merchant" && count.set(n.community, (count.get(n.community) ?? 0) + 1));
    return [...count].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, n], i) => ({ id, n, colour: ["#168c78", "#c18a39", "#5b6fb0", "#a8506b"][i] }));
  }, [graph]);

  /* What the filters leave on screen. Pure, so the counts below never depend on drawing order. */
  const visible = useMemo(() => {
    const nodes = new Set<string>(), edges = new Set<string>();
    let transfers = 0, value = 0;
    const allowed = new Set(graph?.nodes.filter((n) => !hidden.has(n.id) && (n.kind !== "bank_account" || n.score >= minRisk)).map((n) => n.id));
    for (const e of graph?.edges ?? []) {
      const txns = e.txns.filter((t) => inRange(t.ts));
      if (!relations.has(e.relation) || !allowed.has(e.source) || !allowed.has(e.target) || (e.txns.length && !txns.length)) continue;
      edges.add(e.id); nodes.add(e.source).add(e.target);
      transfers += txns.length; value += txns.reduce((s, t) => s + t.amount, 0);
    }
    if (!range) graph?.nodes.forEach((n) => { if (allowed.has(n.id) && n.kind !== "device" && n.kind !== "phone") nodes.add(n.id); });
    return { nodes, edges, transfers, value };
  }, [graph, relations, minRisk, range, inRange, hidden]);

  const applyVisibility = () => {
    const c = cy.current;
    if (!c || !graph) return;
    c.batch(() => {
      for (const n of graph.nodes) {
        const el = c.$id(n.id);
        el.toggleClass("gone", !visible.nodes.has(n.id));
        const cluster = colour === "cluster" && n.kind !== "merchant" ? clusters.find((k) => k.id === n.community)?.colour ?? (n.kind === "bank_account" ? "#a4aaa3" : undefined) : undefined;
        if (cluster) el.data("cluster", cluster); else el.removeData("cluster");
        const folded = collapsed[n.id]?.length;
        el.data({ collapsed: !!folded, label: folded ? `${n.name}  +${folded}` : n.name });
      }
      for (const e of graph.edges) c.$id(e.id).toggleClass("gone", !visible.edges.has(e.id));
    });
  };

  /* Draw elements, then apply filters. Layout only runs when the set of elements changes. */
  useEffect(() => {
    const c = cy.current;
    if (!c || !graph) return;
    const signature = graph.nodes.map((n) => n.id).join() + graph.edges.length;
    if (drawn.current !== signature) {
      const max = Math.max(...graph.edges.flatMap((e) => (e.txns.length ? [e.txns.reduce((s, t) => s + t.amount, 0)] : [])), 1);
      const spread = 90 * Math.sqrt(graph.nodes.length) + 120;
      const old = new Map(c.nodes().map((n) => [n.id(), { ...n.position() }]));
      const fresh = !old.size || !graph.nodes.some((n) => old.has(n.id));
      const anchor = selected?.type === "node" ? old.get(selected.id) : undefined;
      const els: ElementDefinition[] = [
        ...graph.nodes.map((n, i) => ({ group: "nodes" as const, data: { ...n, label: n.name, size: ["device", "phone"].includes(n.kind) ? 24 : n.kind === "merchant" ? 24 : 25 + n.score * 0.3 },
          position: old.get(n.id) ?? (!fresh && anchor ? { x: anchor.x + 130 * Math.cos(i * 2.4), y: anchor.y + 130 * Math.sin(i * 2.4) } : { x: n.x * spread, y: n.y * spread }) })),
        ...graph.edges.map((e) => { const total = e.txns.reduce((s, t) => s + t.amount, 0); return { group: "edges" as const, data: { id: e.id, source: e.source, target: e.target, relation: e.relation, money: e.txns.length > 0, width: 1 + 4.5 * Math.sqrt(total / max), hot: e.txns.some((t) => t.score >= 50) } }; }),
      ];
      c.batch(() => { c.elements().remove(); c.add(els); });
      drawn.current = signature;
      c.style(sheet());
      applyVisibility();
      fit(undefined, false, true);
      arrange(c, layout, () => fit());
    }
  }, [graph, fit]); // eslint-disable-line react-hooks/exhaustive-deps

  const relayout = (name: LayoutName) => {
    setLayout(name);
    if (cy.current) arrange(cy.current, name, () => fit());
  };

  useEffect(applyVisibility, [visible, colour, clusters, collapsed]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Selection, highlight and labels */
  useEffect(() => {
    const c = cy.current;
    if (!c || !graph) return;
    c.batch(() => {
      c.elements().removeClass("dim near path").unselect();
      c.edges().removeData("amount");
      const text = (id: string, dated: boolean) => {
        const e = graph.edges.find((x) => x.id === id);
        const txns = e?.txns.filter((t) => inRange(t.ts)) ?? [];
        if (!txns.length) return undefined;
        const total = brief(txns.reduce((s, t) => s + t.amount, 0));
        return dated ? `${total}${txns.length > 1 ? ` in ${txns.length}` : ""}\n${stamp(txns[txns.length - 1].ts)}` : total;
      };
      const tag = (edges: cytoscape.EdgeCollection, dated: boolean) => edges.forEach((e) => { const t = text(e.id(), dated); if (t) e.data("amount", t); });
      if (amounts) tag(c.edges(), false);
      if (path) {
        const ids = path.nodes.map((n) => n.id);
        const nodes = c.nodes().filter((n) => ids.includes(n.id()));
        const steps = c.edges().filter((e) => { const i = ids.indexOf(e.source().id()), j = ids.indexOf(e.target().id()); return i >= 0 && j >= 0 && (path.directed ? j - i === 1 : Math.abs(i - j) === 1) || (e.data("relation").startsWith("shared_") && nodes.contains(e.source())); });
        c.elements().addClass("dim");
        nodes.union(steps).union(steps.connectedNodes()).removeClass("dim").addClass("path");
        tag(steps, true);
      }
      const el = selected ? c.$id(selected.id) : null;
      if (el?.length) {
        el.select();
        if (el.isNode() && c.width() > 820) { // keep the selected account clear of the inspector
          const over = el.renderedPosition().x - (c.width() - 470);
          if (over > 0) c.animate({ panBy: { x: -over - 60, y: 0 } }, { duration: 260 });
        }
        const around = el.isNode() ? el.closedNeighborhood() : (el as cytoscape.CollectionReturnValue).union((el as cytoscape.CollectionReturnValue).connectedNodes());
        if (!path) { c.elements().not(around).addClass("dim"); around.nodes().not(el).addClass("near"); }
        tag(el.isNode() ? el.connectedEdges() : (el as unknown as cytoscape.EdgeCollection), !el.isNode() || el.connectedEdges().not(".gone").length <= 6);
      }
    });
  }, [selected, graph, amounts, path, inRange]);

  const merge = (extra: GraphData) => setGraph((g) => {
    if (!g) return extra;
    const nodes = new Map(g.nodes.map((n) => [n.id, n])), edges = new Map(g.edges.map((e) => [e.id, e]));
    extra.nodes.forEach((n) => { if (!nodes.has(n.id)) nodes.set(n.id, n); });
    extra.edges.forEach((e) => edges.set(e.id, e));
    return { ...g, nodes: [...nodes.values()], edges: [...edges.values()] };
  });

  const expand = async (id: string) => {
    if (collapsed[id]) { setCollapsed(({ [id]: _, ...rest }) => rest); return; }
    try {
      const before = graph!.nodes.length;
      const extra = await send<GraphData>("GET", `/graph${query({ scope: `account:${id}`, depth: 1 })}`);
      const known = new Set(graph!.nodes.map((n) => n.id));
      const added = extra.nodes.filter((n) => !known.has(n.id)).length;
      if (added) merge(extra);
      toast(added ? `${plural(added, "connected entity", "connected entities")} added to ${plural(before, "node")}` : "Every direct connection is already shown");
    } catch (e) { toast((e as ApiError).message, "error"); }
  };

  /** Hide whatever is reachable only through this node. */
  const collapse = (id: string) => {
    const c = cy.current!;
    const live = c.elements().not(".gone").not(c.$id(id));
    const parts = live.components().sort((a, b) => b.nodes().length - a.nodes().length);
    const ids = parts.slice(1).filter((p) => p.nodes().some((n) => n.neighborhood().contains(c.$id(id)))).flatMap((p) => p.nodes().map((n) => n.id()));
    if (!ids.length) return toast("Nothing depends only on this account, so there is no branch to collapse");
    setCollapsed((x) => ({ ...x, [id]: ids }));
    toast(`${plural(ids.length, "entity", "entities")} folded into this account`);
  };

  const trace = async () => {
    if (!ends[0] || !ends[1]) return;
    try {
      const r = await send<GraphData & { found: boolean; path: Party[]; directed: boolean }>("GET", `/graph/path${query({ source: ends[0].id, target: ends[1].id })}`);
      if (!r.found) return toast("No observed connection links these two accounts");
      merge(r);
      setSelected(null);
      setPath({ nodes: r.path, directed: r.directed });
      setTimeout(() => { const c = cy.current!; fit(c.nodes().filter((n) => r.path.some((p) => p.id === n.id()))); }, 750);
    } catch (e) { toast((e as ApiError).message, "error"); }
  };

  const focusOn = (id: string) => { setPath(null); setSelected({ type: "node", id }); const c = cy.current!; fit(c.$id(id).closedNeighborhood(), true); };
  const matches = find.trim() ? graph?.nodes.filter((n) => (n.name + n.id).toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) ?? [] : [];
  const node = selected?.type === "node" ? graph?.nodes.find((n) => n.id === selected.id) : undefined;
  const edge = selected?.type === "edge" ? graph?.edges.find((e) => e.id === selected.id) : undefined;
  const byId = useMemo(() => new Map(graph?.nodes.map((n) => [n.id, n])), [graph]);
  const network = list?.items.find((n) => scope === `network:${n.id}`);
  const setScope = (s: string) => setParams(s === "risk" ? {} : { scope: s });
  const close = useCallback(() => setSelected(null), []);

  return (
    <div className="fixed inset-0 z-10">
      <h1 className="sr-only">Network Explorer</h1>
      <div className="absolute inset-0 opacity-60" style={{ backgroundImage: "radial-gradient(color-mix(in srgb, var(--muted) 34%, transparent) 0.8px, transparent 0.9px)", backgroundSize: "22px 22px" }} />
      <div className="absolute inset-0"><div ref={holder} className="h-full w-full" role="img" aria-label={`Relationship graph with ${visible.nodes.size} entities. Account details are also available in Account Intelligence.`} /></div>
      {loading && !graph && <div className="absolute inset-0 grid place-items-center text-muted" role="status">Drawing the network…</div>}
      {error && <div className="absolute inset-0 grid place-items-center"><div className="glass glass-dense"><Failure error={error} retry={reload} />{scope !== "risk" && <div className="pb-6 text-center"><button className="btn btn-plain" onClick={() => setScope("risk")}>Show all risk networks</button></div>}</div></div>}
      {graph && !graph.nodes.length && !error && <div className="absolute inset-0 grid place-items-center"><div className="glass glass-dense"><Empty title="No high-risk networks right now">Lower the network threshold in Settings, or view the whole ledger instead.</Empty><div className="pb-6 text-center"><button className="btn btn-plain" onClick={() => setScope("all")}>Show the whole ledger</button></div></div></div>}

      {/* controls */}
      <div className="glass !absolute left-3 top-[76px] flex z-10 max-h-[calc(100dvh-170px)] w-[264px] flex-col overflow-hidden md:left-[86px]">
        <button className="flex items-center gap-2 px-3.5 py-2.5 text-left font-medium" aria-expanded={panel} onClick={() => setPanel(!panel)}><SlidersHorizontal size={15} /><span className="flex-1 truncate">{network ? `${network.id} ${network.label}` : scope === "all" ? "Whole ledger" : scope === "risk" ? "All risk networks" : "Neighbourhood"}</span>{panel ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</button>
        <AnimatePresence initial={false}>{panel && <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="min-h-0 overflow-y-auto"><div className="space-y-3.5 px-3.5 pb-3.5">
          <select className="field" aria-label="Network in view" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="risk">All risk networks</option>{list?.items.map((n) => <option key={n.id} value={`network:${n.id}`}>{n.id}: {n.label}</option>)}<option value="all">Whole ledger</option>
            {!["risk", "all"].includes(scope) && !network && <option value={scope}>{scope.split(":")[1]}</option>}
          </select>
          <div className="relative"><input className="field" placeholder="Find in this view" aria-label="Find in this view" value={find} onChange={(e) => setFind(e.target.value)} />
            {!!matches.length && <div className="mt-1 rounded-lg bg-surface p-1 shadow-sm">{matches.map((n) => <button key={n.id} className="block w-full truncate rounded-md px-2 py-1 text-left hover:bg-sunken" onClick={() => { focusOn(n.id); setFind(""); }}>{n.name}</button>)}</div>}
            {!!find.trim() && !matches.length && <p className="mt-1 text-[12.5px] text-muted">Not in this view. Use Search to look across the ledger.</p>}</div>
          <Segmented label="Layout" value={layout} onChange={relayout} options={[["force", "Force"], ["hierarchy", "Flow"], ["circle", "Circular"]]} />
          <div><div className="mb-1 text-[12px] text-muted">Relationships</div>{RELATIONS.map(([id, label, line]) => {
            const n = graph?.edges.filter((e) => e.relation === id).length ?? 0;
            return <Switch key={id} on={relations.has(id)} onChange={(v) => setRelations((s) => { const x = new Set(s); v ? x.add(id) : x.delete(id); return x; })}><LineKey kind={line} /><span className="truncate">{label}</span><span className="num text-muted">{n}</span></Switch>;
          })}</div>
          <div><div className="mb-1.5 text-[12px] text-muted">Show accounts scoring at least</div><Segmented label="Minimum risk" value={String(minRisk)} onChange={(v) => setMinRisk(+v)} options={[["0", "Any"], ["25", "25"], ["50", "50"], ["75", "75"]]} /></div>
          <div><div className="mb-1.5 text-[12px] text-muted">Colour accounts by</div><Segmented label="Colour by" value={colour} onChange={setColour} options={[["risk", "Risk band"], ["cluster", "Cluster"]]} />
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-soft">
              {colour === "risk" ? [["Critical", "critical"], ["High", "high"], ["Elevated", "elevated"], ["Low", "low"]].map(([t, c]) => <span key={t} className="flex items-center gap-2"><i className="size-2.5 rounded-full" style={{ background: `var(--${c})` }} />{t}</span>)
                : clusters.map((k, i) => <span key={k.id} className="flex items-center gap-2"><i className="size-2.5 rounded-full" style={{ background: k.colour }} />Cluster {i + 1} <span className="text-muted">{k.n}</span></span>)}
              <span className="flex items-center gap-2"><i className="ml-px size-[8px] rotate-45 bg-ink" />Beneficiary</span><span className="flex items-center gap-2"><i className="size-2.5 rounded-[3px] border-[1.5px] border-accent" />Device, phone</span><span className="flex items-center gap-2"><i className="size-2.5 rounded-[3px] border-[1.5px] border-muted" />Merchant</span>
            </div>
            {colour === "cluster" && <p className="mt-1.5 text-[12px] text-muted">Louvain communities from transfer counts and shared identifiers. The four largest are coloured.</p>}</div>
          <div className="space-y-0.5"><Switch on={amounts} onChange={setAmounts}>Amounts on every transfer</Switch>{(scope === "risk" || !!network) && <Switch on={sources} onChange={setSources}>Include outside payers</Switch>}</div>
        </div></motion.div>}</AnimatePresence>
      </div>

      {/* bottom: period + view tools */}
      <div className={cx("absolute bottom-3 left-3 right-3 flex items-end gap-3 transition-[right] duration-300 md:left-[86px]", (selected || txn) && "max-md:hidden md:right-[411px]")}>
        <div className="glass min-w-0 flex-1 px-4 pb-2 pt-2.5">
          <div className="num mb-1 truncate text-[12.5px]"><b className="font-semibold">{plural(visible.nodes.size, "entity", "entities")}</b><span className="text-muted">, {plural(visible.transfers, "transfer")} worth {brief(visible.value)} in view</span></div>
          {graph && <PeriodBrush edges={graph.edges} range={range} onChange={setRange} />}
        </div>
        <div className="glass flex flex-col p-1 max-sm:hidden">
          <button className="icon-btn" aria-label="Zoom in" onClick={() => cy.current?.animate({ zoom: { level: cy.current.zoom() * 1.3, renderedPosition: { x: cy.current.width() / 2, y: cy.current.height() / 2 } } }, { duration: 160 })}><Plus size={16} /></button>
          <button className="icon-btn" aria-label="Zoom out" onClick={() => cy.current?.animate({ zoom: { level: cy.current.zoom() / 1.3, renderedPosition: { x: cy.current.width() / 2, y: cy.current.height() / 2 } } }, { duration: 160 })}><Minus size={16} /></button>
          <button className="icon-btn" aria-label="Fit network to view" onClick={() => fit()}><Maximize2 size={15} /></button>
        </div>
      </div>

      {/* path finder */}
      <div className={cx("absolute right-3 top-[76px] max-sm:top-[126px]", (selected || txn) && "hidden")}>
        {!pathOpen ? <button className="glass flex items-center gap-2 !rounded-xl px-3.5 py-2 font-medium" onClick={() => setPathOpen(true)}><Route size={15} />Find a path</button> :
          <div className="glass glass-dense w-[290px] p-3.5"><div className="mb-2 flex items-center justify-between"><b className="font-semibold">Shortest path</b><button className="icon-btn -mr-1.5 -mt-1" aria-label="Close path finder" onClick={() => { setPathOpen(false); setPath(null); }}><X size={15} /></button></div>
            <div className="space-y-2"><AccountPicker label="From" value={ends[0]} onChange={(p) => setEnds([p, ends[1]])} /><AccountPicker label="To" value={ends[1]} onChange={(p) => setEnds([ends[0], p])} /></div>
            <button className="btn btn-primary mt-3 w-full" disabled={!ends[0] || !ends[1]} onClick={trace}>Find path</button>
            {path && <div className="mt-3 border-t border-[var(--glass-rim)] pt-3"><p className="mb-2 text-[12.5px] text-muted">{path.directed ? `Money can be followed in ${plural(path.nodes.length - 1, "transfer step")}.` : "No one-way money path. This is the shortest association, ignoring direction."}</p>
              <ol className="space-y-1">{path.nodes.map((p) => <li key={p.id}><button className="flex w-full justify-between gap-2 text-left hover:underline" onClick={() => focusOn(p.id)}><span className="truncate">{p.name}</span><Score value={p.score} band={p.band} /></button></li>)}</ol></div>}
          </div>}
      </div>

      <NodePanel node={txn ? undefined : node} onClose={close} onExpand={expand} onCollapse={collapse} folded={!!(node && collapsed[node.id])} onFocus={focusOn} onScope={setScope} graph={graph} />
      <Inspector open={!txn && !!edge} onClose={close} title={edge && <><div className="font-semibold">{RELATIONS.find((r) => r[0] === edge.relation)?.[1]}</div><div className="text-muted">{byId.get(edge.source)?.name} {edge.txns.length ? "to" : "and"} {byId.get(edge.target)?.name}</div></>}
        footer={!!edge?.txns.length && <button className="btn btn-primary btn-sm" onClick={() => investigate({ title: `${byId.get(edge.source)?.name} to ${byId.get(edge.target)?.name}`, accounts: [edge.source, edge.target], transactions: edge.txns.map((t) => t.id) })}>Add to investigation</button>}>
        {edge && (edge.txns.length ? <>
          <Facts items={[["Observed transfers", edge.txns.length], ["Total value", money(edge.txns.reduce((s, t) => s + t.amount, 0))], ["First", stamp(edge.txns[0].ts)], ["Last", stamp(edge.txns[edge.txns.length - 1].ts)]]} />
          <h3 className="mb-1 mt-5 font-semibold">Transfers</h3><div className="-mx-2">{[...edge.txns].reverse().map((t) => <Flow key={t.id} from={byId.get(edge.source)!.name} to={byId.get(edge.target)!.name} amount={t.amount} at={t.ts} onClick={() => openTxn(t.id)} extra={<span>{t.type}</span>} />)}</div>
        </> : <p>{edge.detail ?? "Both were observed against the same identifier. Sharing can have ordinary explanations, such as family or a small business."}</p>)}
      </Inspector>
    </div>
  );
}

const LineKey = ({ kind }: { kind: string }) => {
  const p = ({ solid: ["var(--muted)", 2, ""], double: ["var(--muted)", 4, ""], dashed: ["var(--accent)", 2, "5 3"], dotted: ["var(--accent)", 2.4, "0.5 4"], wave: ["var(--elevated)", 1.6, "7 2 1.5 2"], thin: ["var(--muted)", 1, "1.5 2.5"] } as Record<string, [string, number, string]>)[kind];
  return <svg width="22" height="8" className="shrink-0" aria-hidden><line x1="1" x2="21" y1="4" y2="4" stroke={p[0]} strokeWidth={p[1]} strokeDasharray={p[2]} strokeLinecap="round" />{kind === "double" && <line x1="1" x2="21" y1="4" y2="4" stroke="var(--surface)" strokeWidth="1.2" />}</svg>;
};

function NodePanel({ node, onClose, onExpand, onCollapse, folded, onFocus, onScope, graph }: { node?: GNode; graph: GraphData | null; onClose: () => void; onExpand: (id: string) => void; onCollapse: (id: string) => void; folded: boolean; onFocus: (id: string) => void; onScope: (s: string) => void }) {
  const identifier = node?.kind === "device" || node?.kind === "phone";
  const { data: a, error } = useApi<AccountDetail>(node && !identifier ? `/accounts/${node.id}` : null);
  const { investigate } = useWorkbench();
  const users = identifier ? graph?.edges.filter((e) => e.target === node!.id).map((e) => graph.nodes.find((n) => n.id === e.source)!) ?? [] : [];
  return (
    <Inspector open={!!node} onClose={onClose}
      title={node && <><div className="truncate text-[17px] font-semibold leading-tight tracking-[-0.01em]">{node.name}</div><div className="mono mt-0.5 text-muted">{node.id}</div></>}
      footer={node && !identifier && <>
        <Link className="btn btn-primary btn-sm" to={`/trails?origin=${node.id}`}>Trace funds</Link><Link className="btn btn-plain btn-sm" to={`/accounts/${node.id}`}>Full profile</Link><Link className="btn btn-plain btn-sm" to={`/transactions?account=${node.id}`}>Transactions</Link>
        {a?.investigations[0] ? <Link className="btn btn-plain btn-sm" to={`/investigations/${a.investigations[0].id}`}>{a.investigations[0].id}</Link> : <button className="btn btn-plain btn-sm" onClick={() => investigate({ title: `Review of ${node.name}`, accounts: [node.id] })}>Investigate</button>}
      </>}>
      {!node ? null : identifier ? <>
        <p className="mb-3">{kindLabel[node.kind]} observed on {plural(users.length, "account")} in this view.</p>
        <div className="space-y-2">{users.map((u) => <button key={u.id} className="flex w-full items-center justify-between gap-3 text-left" onClick={() => onFocus(u.id)}><PartyCell p={u} link={false} /><Score value={u.score} band={u.band} /></button>)}</div>
        <p className="mt-4 text-[12.5px] text-muted">Sharing can have ordinary explanations, such as family members or staff using one device.</p>
        <button className="btn btn-plain btn-sm mt-3" onClick={() => onScope(`identifier:${node.id}`)}><Crosshair size={13} />Show only these accounts</button>
      </> : error ? <Failure error={error} /> : !a ? <Rows n={9} /> : <>
        <div className="mb-4 flex items-end justify-between"><Score value={a.score} band={a.band} size="lg" label /><span className="text-right text-[12.5px] text-muted">{a.type}<br />{node.role ?? kindLabel[a.kind]}</span></div>
        <div className="mb-4 flex gap-2"><button className="btn btn-plain btn-sm flex-1" onClick={() => onExpand(node.id)}><Plus size={13} />{folded ? "Unfold branch" : node.hidden_neighbours ? `Expand ${node.hidden_neighbours} hidden` : "Expand"}</button><button className="btn btn-plain btn-sm flex-1" disabled={folded} onClick={() => onCollapse(node.id)}><Minus size={13} />Collapse branch</button></div>
        <InOut a={a} />
        <div className="mt-4"><Facts items={[["Connected accounts", a.connected], ["Identifiers", a.identifiers.length], ["First activity", stamp(a.first_seen)], ["Last activity", stamp(a.last_seen)]]} /></div>
        <h3 className="mb-1.5 mt-5 font-semibold">Notable signals</h3>
        {a.signals.slice(0, 5).map((s) => <div key={s.id} className="mb-2.5"><div className="flex justify-between gap-3"><span>{s.title}</span><span className="num text-muted">+{s.points}</span></div><p className="text-[12.5px] leading-snug text-muted">{s.detail}</p></div>)}
        {!a.signals.length && <p className="text-muted">No behavioural signals were raised.</p>}{a.signals.length > 5 && <Link className="link" to={`/accounts/${a.id}`}>{a.signals.length - 5} more signals</Link>}
        <h3 className="mb-1.5 mt-5 font-semibold">Largest relationships</h3>
        <div className="space-y-1.5">{a.counterparties.slice(0, 6).map((c) => <button key={c.id} className="flex w-full justify-between gap-3 text-left hover:underline disabled:no-underline disabled:opacity-100" disabled={!graph?.nodes.some((n) => n.id === c.id)} onClick={() => onFocus(c.id)}><span className="truncate">{c.name}</span><span className="num shrink-0 text-muted">{c.in_amount > 0 && `${brief(c.in_amount)} in`}{c.in_amount > 0 && c.out_amount > 0 && ", "}{c.out_amount > 0 && `${brief(c.out_amount)} out`}</span></button>)}</div>
        <p className="mt-5 text-[12.5px] text-muted">The score ranks this account for review. It is not a finding of wrongdoing.</p>
      </>}
    </Inspector>
  );
}

export const InOut = ({ a }: { a: Pick<AccountDetail, "in_amount" | "out_amount" | "in_count" | "out_count"> }) => {
  const max = Math.max(a.in_amount, a.out_amount, 1);
  return <div className="space-y-2">{([["Received", a.in_amount, a.in_count, "var(--accent)"], ["Sent", a.out_amount, a.out_count, "var(--elevated)"]] as const).map(([k, v, n, c]) => (
    <div key={k}><div className="flex justify-between"><span className="text-muted">{k} in {plural(n, "transfer")}</span><span className="num font-medium">{money(v)}</span></div><div className="mt-1 h-[5px] rounded-full bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]"><div className="h-full rounded-full" style={{ width: `${(v / max) * 100}%`, background: c }} /></div></div>))}</div>;
};
