import { motion } from "framer-motion";
import { GitFork, GitMerge, Pause, Play, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { query, useApi } from "../lib/api";
import { brief, duration, money, plural, stamp } from "../lib/format";
import type { Attribution, Party, Trail, TrailEdge, TrailEvent } from "../lib/types";
import { AccountPicker } from "../components/AccountPicker";
import { cx, Empty, Facts, Failure, Inspector, PageHead, Score, SectionTitle, Skeleton } from "../components/ui";
import { useWorkbench } from "../components/Workbench";

const KINDS: Attribution[] = ["observed", "continuation", "inferred", "uncertain"];
/* Attribution strength is ordered, so it is carried by hatching as well as tone. */
const fill = (k: Attribution) => ({ observed: "var(--band-1)", continuation: "var(--band-2)", inferred: "url(#h-inferred)", uncertain: "url(#h-uncertain)" })[k];
const Key = ({ k }: { k: Attribution }) => <svg width="20" height="11" className="shrink-0" aria-hidden><rect width="20" height="11" rx="2.5" fill={fill(k)} /></svg>;

interface Box { x: number; y: number; h: number; in: number; out: number; hop: number }
const W = 1080, BAR = 9, PAD = { l: 8, r: 190, t: 34, b: 14 };

function layoutTrail(trail: Trail, height: number) {
  const value = (n: Trail["nodes"][number]) => Math.max(n.in_amount, n.out_amount, 1);
  const cols: Trail["nodes"][] = [];
  for (const n of trail.nodes) (cols[n.hop] ??= []).push(n);
  const gap = 24;
  const scale = Math.min(...cols.filter(Boolean).map((c) => (height - PAD.t - PAD.b - gap * (c.length - 1)) / c.reduce((s, n) => s + value(n), 0)));
  const box = new Map<string, Box>();
  const last = Math.max(cols.length - 1, 1);
  cols.forEach((col, i) => {
    if (i) { // order by the average position of whatever feeds each account, to limit crossings
      const centre = (id: string) => { const f = trail.edges.filter((e) => e.target === id && box.has(e.source)); return f.length ? f.reduce((s, e) => s + (box.get(e.source)!.y + box.get(e.source)!.h / 2) * e.amount, 0) / f.reduce((s, e) => s + e.amount, 0) : 0; };
      const rank = new Map(col.map((n) => [n.id, centre(n.id)]));
      col.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    }
    const total = col.reduce((s, n) => s + value(n) * scale, 0) + gap * (col.length - 1);
    let y = PAD.t + (height - PAD.t - PAD.b - total) / 2;
    for (const n of col) { const h = Math.max(value(n) * scale, 3); box.set(n.id, { x: PAD.l + ((W - PAD.l - PAD.r) * i) / last, y, h, in: 0, out: 0, hop: i }); y += h + gap; }
  });
  const yOf = (id: string) => box.get(id)?.y ?? 0;
  const ribbons = new Map<string, { d: string; back: boolean }>();
  for (const e of [...trail.edges].sort((a, b) => yOf(a.target) - yOf(b.target) || +new Date(a.timestamp) - +new Date(b.timestamp))) { const s = box.get(e.source)!; (e as TrailEdge & { sy: number }).sy = s.y + s.out; s.out += e.amount * scale; }
  for (const e of [...trail.edges].sort((a, b) => yOf(a.source) - yOf(b.source) || +new Date(a.timestamp) - +new Date(b.timestamp))) {
    const s = box.get(e.source)!, t = box.get(e.target)!, w = Math.max(e.amount * scale, 1.2), sy = (e as TrailEdge & { sy: number }).sy, ty = t.y + t.in;
    t.in += e.amount * scale;
    const x1 = s.x + BAR + 1.5, x2 = t.x - 1.5, back = t.hop <= s.hop, m = (x1 + x2) / 2;
    const d = back ? `M${x1},${s.y + 4} C${x1 + 70},${s.y - 40} ${t.x + 70},${t.y - 40} ${t.x + BAR + 2},${t.y + 4}`
      : `M${x1},${sy} C${m},${sy} ${m},${ty} ${x2},${ty} L${x2},${ty + w} C${m},${ty + w} ${m},${sy + w} ${x1},${sy + w} Z`;
    ribbons.set(e.id, { d, back });
  }
  return { box, ribbons, columns: cols.length };
}

export default function Trails() {
  const [params, setParams] = useSearchParams();
  const { data: origins } = useApi<(Party & { reason: string })[]>("/trails/origins");
  const origin = params.get("origin") ?? origins?.[0]?.id ?? "";
  const depth = Number(params.get("depth") ?? 4), from = params.get("from") ?? "", to = params.get("to") ?? "", min = params.get("min") ?? "";
  const set = (patch: Record<string, string | number>) => setParams((p) => { const n = new URLSearchParams(p); if (origin) n.set("origin", origin); for (const [k, v] of Object.entries(patch)) v === "" ? n.delete(k) : n.set(k, String(v)); return n; }, { replace: true });
  const [amount, setAmount] = useState(min);
  useEffect(() => { const t = setTimeout(() => { if (amount !== min) set({ min: amount }); }, 350); return () => clearTimeout(t); }, [amount]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, previous, error, loading, reload } = useApi<Trail>(origin ? `/trails${query({ origin, depth, date_from: from, date_to: to, min_amount: min })}` : null);
  const trail = error ? undefined : data ?? previous;
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [pickId, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const { openTxn, txn, closeTxn, investigate } = useWorkbench();
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => { setStep(null); setPlaying(false); setFocus(null); setPick(null); }, [data]);
  useEffect(() => { if (pickId) closeTxn(); }, [pickId, closeTxn]);
  const edges = trail?.edges ?? [];
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setStep((s) => { const n = (s ?? 0) + 1; if (n >= edges.length) { setPlaying(false); return null; } return n; }), Math.max(110, Math.min(620, 9000 / edges.length)));
    return () => clearInterval(t);
  }, [playing, edges.length]);
  useEffect(() => { const el = listRef.current; if (step !== null && el) { const row = el.children[step - 1] as HTMLElement | undefined; if (row) el.scrollTop = row.offsetTop - el.clientHeight / 2; } }, [step]);

  const most = Math.max(0, ...Object.values(edges.reduce<Record<string, Set<string>>>((a, e) => { (a[e.hop] ??= new Set()).add(e.target); return a; }, {})).map((s) => s.size));
  const height = Math.min(640, Math.max(330, most * 58 + 60));
  const plan = useMemo(() => (trail && edges.length ? layoutTrail(trail, height) : null), [trail, edges.length, height]);
  const names = useMemo(() => new Map(trail?.nodes.map((n) => [n.id, n.name])), [trail]);
  const shown = step === null ? edges.length : step;
  const picked = edges.find((e) => e.id === pickId);
  const related = (e: TrailEdge) => (focus ? e.source === focus || e.target === focus : true) && (hover ? e.id === hover : true) && (pickId ? e.id === pickId || !!hover : true);
  const live = useMemo(() => { const s = new Set([trail?.origin.id]); edges.slice(0, shown).forEach((e) => { s.add(e.source); s.add(e.target); }); return s; }, [edges, shown, trail]);
  const close = useCallback(() => setPick(null), []);

  return (
    <>
      <PageHead title={trail && edges.length ? <>{brief(trail.summary.origin_outflow, true)} left {trail.origin.name} and passed through {plural(trail.summary.accounts - 1, "account")} in {plural(trail.summary.hops, "hop")}</> : "Follow money from one account"}
        note={trail && edges.length ? !trail.origin_inflow.count ? "No receipts were observed for this account in the same period, so where the money came from is unknown." : `${money(trail.origin_inflow.amount)} was received by this account in the same period, across ${plural(trail.origin_inflow.count, "transfer")}.` : "Choose where to start. Every onward transfer is reconstructed in time order."}>
        {trail && !!edges.length && <><Link className="btn btn-plain" to={`/network?scope=account:${origin}`}>View in network</Link><button className="btn btn-primary" onClick={() => investigate({ title: `Money trail from ${trail.origin.name}`, description: `${money(trail.summary.origin_outflow)} followed across ${trail.summary.transfers} transfers and ${trail.summary.hops} hops.`, accounts: trail.nodes.map((n) => n.id), transactions: edges.map((e) => e.id) })}>Add trail to investigation</button></>}
      </PageHead>

      <div className="glass mb-6 grid grid-cols-2 items-end gap-3 p-3.5 md:grid-cols-6 xl:grid-cols-[minmax(210px,1.6fr)_auto_1fr_1fr_1fr] !z-20">
        <div className="col-span-2 md:col-span-3 xl:col-span-1"><AccountPicker label="Originating account" value={trail && trail.origin.id === origin ? trail.origin : null} suggested={origins} onChange={(p) => p && setParams({ origin: p.id, depth: String(depth) })} /></div>
        <div className="col-span-2 md:col-span-3 xl:col-span-1"><div className="mb-1 text-[12px] text-muted">Depth in hops</div><div className="flex gap-1" role="radiogroup" aria-label="Depth in hops">{[1, 2, 3, 4, 5, 6].map((d) => <button key={d} role="radio" aria-checked={d === depth} onClick={() => set({ depth: d })} className={cx("num size-[34px] rounded-[9px] border text-[13px]", d === depth ? "border-ink bg-ink font-medium text-canvas" : "border-line bg-surface hover:bg-sunken")}>{d}</button>)}</div></div>
        <label className="md:col-span-2 xl:col-span-1"><span className="mb-1 block text-[12px] text-muted">From date</span><input type="date" className="field min-w-0" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="md:col-span-2 xl:col-span-1"><span className="mb-1 block text-[12px] text-muted">To date</span><input type="date" className="field min-w-0" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value })} /></label>
        <label className="col-span-2 xl:col-span-1"><span className="mb-1 block text-[12px] text-muted">Minimum amount</span><input type="number" min={0} step={1000} placeholder="Any" className="field" value={amount} onChange={(e) => setAmount(e.target.value.replace("-", ""))} /></label>
      </div>

      {error ? <div className="sheet"><Failure error={error} retry={reload} /></div> : !trail ? <Skeleton className="h-[430px]" /> : !edges.length || !plan ? <div className="sheet"><Empty title="No onward transfers match">{trail.origin.name} did not send anything that fits these dates and this minimum amount.</Empty></div> : <div className={cx("transition-opacity", loading && "opacity-60")}>
        <section className="sheet overflow-hidden" aria-label="Fund flow">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-4 py-2.5">
            {KINDS.filter((k) => trail.summary.kinds[k]).map((k) => <span key={k} className="flex items-center gap-2 text-[12.5px]" title={trail.labels[k].description}><Key k={k} />{trail.labels[k].title}<span className="num text-muted">{trail.summary.kinds[k]}</span></span>)}
            {focus && <button className="link ml-auto text-[12.5px]" onClick={() => setFocus(null)}>Stop highlighting {names.get(focus)}</button>}
          </div>
          <div className="overflow-x-auto"><svg viewBox={`0 0 ${W} ${height}`} className="block w-full min-w-[760px]" role="img" aria-label={`Flow of funds from ${trail.origin.name} over ${trail.summary.hops} hops. The transfers are listed below.`}>
            <defs>
              <pattern id="h-inferred" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--band-3)" opacity=".4" /><rect width="2.6" height="6" fill="var(--band-3)" /></pattern>
              <pattern id="h-uncertain" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="7" height="7" fill="var(--band-4)" opacity=".22" /><rect width="1.6" height="7" fill="var(--band-4)" /></pattern>
            </defs>
            {Array.from({ length: plan.columns }, (_, i) => <text key={i} x={PAD.l + ((W - PAD.l - PAD.r) * i) / Math.max(plan.columns - 1, 1)} y={20} fontSize="11.5" fill="var(--muted)">{i === 0 ? "Origin" : `Hop ${i}`}</text>)}
            {edges.map((e, i) => { const r = plan.ribbons.get(e.id)!; const on = i < shown; return (
              <motion.path key={e.id} d={r.d} initial={false} animate={{ opacity: !on ? 0 : related(e) ? (r.back ? 0.8 : 0.72) : 0.1 }} transition={{ duration: 0.28 }} fill={r.back ? "none" : fill(e.kind)} stroke={r.back ? "var(--muted)" : "var(--surface)"} strokeWidth={r.back ? 1.5 : 0.7} strokeDasharray={r.back ? "4 3" : undefined}
                style={{ cursor: "pointer", pointerEvents: on ? "auto" : "none" }} onMouseEnter={() => setHover(e.id)} onMouseLeave={() => setHover(null)} onClick={() => setPick(e.id)}><title>{`${names.get(e.source)} to ${names.get(e.target)}: ${money(e.amount)}, ${stamp(e.timestamp)}`}</title></motion.path>); })}
            {trail.nodes.map((n) => { const b = plan.box.get(n.id)!; const on = live.has(n.id); const split = trail.splits.some((s) => s.account.id === n.id), merge = trail.consolidations.some((s) => s.account.id === n.id); return (
              <motion.g key={n.id} initial={false} animate={{ opacity: on ? (focus && focus !== n.id && !edges.some((e) => (e.source === focus && e.target === n.id) || (e.target === focus && e.source === n.id)) ? 0.35 : 1) : 0.16 }} style={{ cursor: "pointer" }} onClick={() => setFocus(focus === n.id ? null : n.id)} role="button" aria-label={`Highlight ${n.name}`}>
                <rect x={b.x} y={b.y} width={BAR} height={b.h} rx={2.5} fill={n.score >= 75 ? "var(--critical)" : n.score >= 50 ? "var(--high)" : n.score >= 25 ? "var(--elevated)" : "var(--ink)"} />
                <text x={b.x + BAR + 7} y={b.y + b.h / 2 - 2} fontSize="12.5" fontWeight="600" fill="var(--ink)" stroke="var(--surface)" strokeWidth="3.5" paintOrder="stroke">{n.name.length > 25 ? n.name.slice(0, 24) + "…" : n.name}</text>
                <text x={b.x + BAR + 7} y={b.y + b.h / 2 + 12} fontSize="11.5" fill="var(--muted)" stroke="var(--surface)" strokeWidth="3.5" paintOrder="stroke" className="num">{brief(Math.max(n.in_amount, n.out_amount))}{split ? ", splits" : ""}{merge ? ", consolidates" : ""}</text>
              </motion.g>); })}
          </svg></div>
          <div className="flex items-center gap-4 border-t border-line px-4 py-2.5">
            <button className="btn btn-plain btn-sm w-[86px]" onClick={() => { if (!playing && step === null) setStep(0); setPlaying(!playing); }}>{playing ? <Pause size={13} /> : <Play size={13} />}{playing ? "Pause" : "Replay"}</button>
            <input type="range" className="scrub" aria-label="Transfers shown, in time order" min={0} max={edges.length} value={shown} style={{ "--p": `${(shown / edges.length) * 100}%` } as React.CSSProperties} onChange={(e) => { setPlaying(false); setStep(+e.target.value === edges.length ? null : +e.target.value); }} />
            <span className="num w-[215px] shrink-0 text-right text-[12.5px] text-muted max-sm:hidden">{shown ? `${stamp(edges[shown - 1].timestamp)}, ${shown} of ${edges.length}` : "Before the first transfer"}</span>
          </div>
        </section>

        <div className="mt-7 grid gap-x-10 gap-y-8 lg:grid-cols-[1.45fr_1fr]">
          <section className="min-w-0"><SectionTitle aside={`${plural(trail.summary.rapid, "rapid transfer")}`}>Transfers in time order</SectionTitle>
            <ol ref={listRef} className="relative max-h-[520px] overflow-y-auto pr-1">{edges.map((e, i) => (
              <li key={e.id} className={cx("transition-opacity", i >= shown && "opacity-25")}><button onClick={() => setPick(e.id)} onMouseEnter={() => setHover(e.id)} onMouseLeave={() => setHover(null)} className={cx("grid w-full grid-cols-[88px_18px_1fr_auto] items-center gap-2 rounded-lg py-1.5 pr-2 text-left hover:bg-sunken", pickId === e.id && "bg-accent-wash")}>
                <span className="mono pl-2 leading-tight text-muted">{stamp(e.timestamp).split(", ").map((x) => <span key={x} className="block">{x}</span>)}</span>
                <span className="relative grid h-full place-items-center"><i className="absolute -inset-y-1.5 w-px bg-line" /><i className="relative size-[9px] rounded-full border-2 border-[var(--canvas)]" style={{ background: `var(--band-${KINDS.indexOf(e.kind) + 1})`, boxSizing: "content-box" }} /></span>
                <span className="min-w-0"><span className="block truncate">{names.get(e.source)} <span className="text-muted">to</span> {names.get(e.target)}</span><span className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted">Hop {e.hop}, {trail.labels[e.kind].title.toLowerCase()}{e.rapid && <span className="inline-flex items-center gap-0.5 text-critical-ink"><Zap size={11} />{duration(e.delay_minutes!)} after receipt</span>}</span></span>
                <span className="num font-medium">{money(e.amount)}</span></button></li>))}</ol>
          </section>
          <div className="space-y-7">
            <Events title="Splitting" icon={<GitFork size={14} className="rotate-90" />} items={trail.splits} none="No account divided funds across several receivers." text={(e) => <>{e.account.name} divided {money(e.amount)} across {plural(e.parties.length, "receiver")}</>} onPick={setFocus} />
            <Events title="Consolidation" icon={<GitMerge size={14} className="rotate-90" />} items={trail.consolidations} none="No trail accounts converged on a common receiver." text={(e) => <>{plural(e.parties.length, "trail account")} sent {money(e.amount)} to {e.account.name}</>} onPick={setFocus} />
            <section><SectionTitle>Where the trail rests</SectionTitle>
              <table className="data"><tbody>{trail.nodes.filter((n) => n.role !== "origin" && n.resting >= 1).sort((a, b) => b.resting - a.resting).slice(0, 7).map((n) => <tr key={n.id}><td className="!pl-0"><Link to={`/accounts/${n.id}`} className="hover:underline">{n.name}</Link></td><td><Score value={n.score} band={n.band} /></td><td className="num !pr-0 text-right">about {brief(n.resting)}</td></tr>)}</tbody></table>
              <p className="mt-2 text-[12.5px] text-muted">Estimated trail funds not yet seen leaving, within the chosen dates and depth.</p></section>
            <p className="border-l-2 border-line pl-3 text-[12.5px] text-muted">{trail.limitation}{trail.omitted > 0 && ` ${plural(trail.omitted, "transfer")} below the minimum amount or with under 5% trail funds ${trail.omitted === 1 ? "is" : "are"} left out.`}</p>
          </div>
        </div>
      </div>}

      <Inspector open={!!picked && !txn} onClose={close} title={picked && <><div className="mono text-muted">{picked.id}</div><div className="num text-[24px] font-semibold leading-tight tracking-tight">{money(picked.amount)}</div><div className="text-muted">{names.get(picked.source)} to {names.get(picked.target)}</div></>}
        footer={picked && <><button className="btn btn-primary btn-sm" onClick={() => openTxn(picked.id)}>Full transaction</button><button className="btn btn-plain btn-sm" onClick={() => setParams({ origin: picked.target, depth: String(depth) })}>Trace from receiver</button></>}>
        {picked && trail && <>
          <div className="mb-4 rounded-xl p-3" style={{ background: "color-mix(in srgb, var(--ink) 5%, transparent)" }}><div className="mb-1 flex items-center gap-2 font-medium"><Key k={picked.kind} />{trail.labels[picked.kind].title}</div><p className="text-[12.5px] text-soft">{trail.labels[picked.kind].description}</p></div>
          {picked.kind !== "observed" && <><h3 className="mb-1.5 font-semibold">How much could be trail funds</h3><RangeBar e={picked} /><p className="mt-2 text-[12.5px] text-muted">At least {money(picked.low)} could not have been covered by the sender's other observed receipts. At most {money(picked.high)} could be trail funds. The estimate assumes money mixes in proportion.</p></>}
          <div className="mt-5"><Facts items={[["Time", stamp(picked.timestamp)], ["Type", picked.type], ["Hop", picked.hop], ["Since last receipt", picked.delay_minutes === null ? "No earlier receipt" : duration(picked.delay_minutes)]]} /></div>
        </>}
      </Inspector>
    </>
  );
}

const RangeBar = ({ e }: { e: TrailEdge }) => { const p = (v: number) => `${(v / e.amount) * 100}%`; return (
  <div className="pb-5 pt-1"><div className="relative h-[10px] rounded-full bg-[color-mix(in_srgb,var(--ink)_9%,transparent)]"><i className="absolute h-full rounded-full bg-[var(--band-2)]" style={{ left: 0, width: p(e.high), opacity: 0.55 }} /><i className="absolute h-full rounded-full bg-accent" style={{ width: p(e.low) }} /><i className="absolute -top-[3px] h-4 w-[2.5px] rounded bg-ink" style={{ left: `calc(${p(e.estimate)} - 1px)` }} /></div>
    <div className="num relative mt-1.5 text-[12px]"><span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `clamp(48px, ${p(e.estimate)}, calc(100% - 48px))` }}>about {money(Math.round(e.estimate))}</span></div></div>); };

const Events = ({ title, icon, items, none, text, onPick }: { title: string; icon: React.ReactNode; items: TrailEvent[]; none: string; text: (e: TrailEvent) => React.ReactNode; onPick: (id: string) => void }) => (
  <section><SectionTitle aside={items.length ? plural(items.length, "event") : undefined}><span className="flex items-center gap-2">{icon}{title}</span></SectionTitle>
    {items.length ? <ul className="max-h-[210px] space-y-0.5 overflow-y-auto">{items.map((e, i) => <li key={i}><button className="-mx-2 block w-[calc(100%+16px)] rounded-lg px-2 py-1.5 text-left hover:bg-sunken" onClick={() => { onPick(e.account.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{text(e)}<span className="mono block text-muted">{stamp(e.at)}</span></button></li>)}</ul> : <p className="text-muted">{none}</p>}</section>
);
