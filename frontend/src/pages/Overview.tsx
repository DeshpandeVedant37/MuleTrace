import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTip, cx, Empty, Failure, Score, SectionTitle, Skeleton, bandVar } from "../components/ui";
import { TxnTable } from "../components/TxnTable";
import { useApi } from "../lib/api";
import { brief, day, money, plural, setCurrency, stamp } from "../lib/format";
import type { Band, Overview as Data } from "../lib/types";

const Thumb = ({ t, tall }: { t: Data["networks"][number]["thumb"]; tall?: boolean }) => {
  const xs = t.nodes.map((n) => n.x), ys = t.nodes.map((n) => n.y), W = 300, H = tall ? 210 : 130, P = 22;
  const sx = (x: number) => P + ((x - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs) || 1)) * (W - 2 * P), sy = (y: number) => P + ((y - Math.min(...ys)) / (Math.max(...ys) - Math.min(...ys) || 1)) * (H - 2 * P);
  const at = new Map(t.nodes.map((n) => [n.id, [sx(n.x), sy(n.y)]]));
  return <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" aria-hidden>
    {t.edges.map(([a, b], i) => { const p = at.get(a)!, q = at.get(b)!; return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="var(--muted)" strokeOpacity=".38" strokeWidth="1" />; })}
    {t.nodes.map((n) => { const [x, y] = at.get(n.id)!; const c = n.kind === "beneficiary" ? "var(--ink)" : n.score >= 75 ? "var(--critical)" : n.score >= 50 ? "var(--high)" : "var(--elevated)"; return n.kind === "beneficiary" ? <rect key={n.id} x={x - 4.5} y={y - 4.5} width="9" height="9" transform={`rotate(45 ${x} ${y})`} fill={c} stroke="var(--canvas)" strokeWidth="1.5" /> : <circle key={n.id} cx={x} cy={y} r={4 + n.score / 24} fill={c} stroke="var(--canvas)" strokeWidth="1.5" />; })}
  </svg>;
};

/** One mark per account, packed inside its band and ordered by score, so the reader sees accounts and not just bars. */
function RiskField({ data }: { data: Data }) {
  const go = useNavigate();
  const [tip, setTip] = useState<Data["distribution"][number] | null>(null);
  const W = 470, base = 128, step = 9.4, rows = 12;
  const bands: [Band, string][] = [["Low", "0 to 24"], ["Elevated", "25 to 49"], ["High", "50 to 74"], ["Critical", "75 to 100"]];
  const columns = bands.map(([b]) => Math.ceil(data.bands[b] / rows)), used = columns.reduce((a, c) => a + Math.max(c, 1), 0);
  const size = Math.min(step, (W - 4 * 62) / Math.max(used - 4, 1));
  let x = 4;
  const groups = bands.map(([b, range], i) => {
    const at = x;
    x += Math.max(columns[i] * size, 62) + (W - 8 - bands.reduce((s, _, k) => s + Math.max(columns[k] * size, 62), 0)) / 3;
    return { b, range, at, items: data.distribution.filter((d) => d.band === b).sort((p, q) => p.score - q.score) };
  });
  return (
    <div>
      <svg viewBox={`0 0 ${W} 168`} className="block w-full" role="img" aria-label={`Accounts by risk band. ${bands.map(([b]) => `${b} ${data.bands[b]}`).join(", ")}.`} onMouseLeave={() => setTip(null)}>
        {groups.map((g) => <g key={g.b}>
          {g.items.map((d, i) => <rect key={d.id} x={g.at + Math.floor(i / rows) * size} y={base - ((i % rows) + 1) * step} width={size - 1.8} height={step - 1.8} rx="2" fill={bandVar[g.b]} opacity={tip && tip.id !== d.id ? 0.55 : 1} className="cursor-pointer" onMouseEnter={() => setTip(d)} onClick={() => go(`/accounts/${d.id}`)} />)}
          <text x={g.at} y={base + 18} fontSize="12.5" fill="var(--soft)">{g.b} <tspan fill="var(--ink)" fontWeight="600">{g.items.length}</tspan></text><text x={g.at} y={base + 34} fontSize="11.5" fill="var(--muted)">{g.range}</text>
        </g>)}
      </svg>
      <div className="h-5 text-[12.5px] text-muted">{tip ? <>{tip.name}, <span className="num">{tip.score.toFixed(0)}</span> of 100</> : "Each mark is one account. Hover to identify, click to open."}</div>
    </div>
  );
}

export default function Overview() {
  const { data: o, error, reload } = useApi<Data>("/overview");
  const go = useNavigate();
  if (error) return <Failure error={error} retry={reload} />;
  if (!o) return <div className="space-y-6" role="status" aria-label="Loading"><Skeleton className="h-20 w-2/3" /><Skeleton className="h-16" /><div className="grid gap-6 lg:grid-cols-3"><Skeleton className="h-64" /><Skeleton className="h-64" /><Skeleton className="h-64" /></div></div>;
  setCurrency(o.dataset.currency);
  const m = o.metrics, words = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
  const open = Object.entries(o.investigations).filter(([, n]) => n);
  const total = open.reduce((s, [, n]) => s + n, 0);
  const tone: Record<string, string> = { New: "var(--band-1)", "Under Review": "var(--band-3)", Escalated: "var(--critical)", Resolved: "var(--band-2)", Closed: "var(--band-4)" };
  return (
    <>
      <header className="mb-8 grid items-end gap-x-12 gap-y-5 lg:grid-cols-[1.7fr_1fr]">
        <div>
          <h1 className="max-w-[25ch] text-[clamp(26px,3.1vw,40px)] font-semibold leading-[1.1] tracking-[-0.032em]">
            {m.networks ? <>{words[m.networks] ?? m.networks} connected {m.networks === 1 ? "network" : "networks"} drew in <span className="text-accent-ink">{brief(m.network_inflow, true)}</span> from {m.network_sources} outside accounts</> : "No connected high-risk networks are visible in this data"}
          </h1>
          <p className="mt-3 text-muted">{o.dataset.name}, as of {stamp(o.as_of)} IST. Recalculated in {o.analysis_ms} ms.</p>
        </div>
        <div className="flex flex-wrap gap-2 lg:justify-end">{!!m.networks && <Link to={`/network?scope=network:${o.networks[0].id}`} className="btn btn-primary">Open the highest-risk network<ArrowRight size={15} /></Link>}<Link to="/alerts" className="btn btn-plain">Review {m.pending_alerts} alerts</Link></div>
      </header>

      <dl className="mb-10 grid grid-cols-2 border-y border-line md:grid-cols-[1.25fr_1fr_1fr_1fr_1fr]">
        {([["Suspicious transaction volume", brief(m.suspicious_volume), `${plural(m.suspicious_transactions, "transfer")} scoring 50+, ${((m.suspicious_volume / (m.total_volume || 1)) * 100).toFixed(0)}% of all value`, "/transactions?band=High"],
          ["Accounts monitored", m.monitored, `Plus ${m.parties - m.monitored} merchants and payees`, "/accounts"], ["Suspicious accounts", m.suspicious, `${m.elevated} more are elevated`, "/accounts?band=High"],
          ["High-risk networks", m.networks, `${m.network_accounts} linked parties`, "/network"], ["Active investigations", m.active_investigations, m.active_investigations ? "Open in the workspace" : "None opened yet", "/investigations"]] as const).map(([k, v, note, to], i) => (
          <Link key={k} to={to} className={cx("group block py-4 pr-5", i > 0 && "md:border-l md:border-line md:pl-5", i % 2 === 1 && "max-md:border-l max-md:border-line max-md:pl-5")}><dt className="text-[12.5px] text-muted">{k}</dt><dd className={cx("num mt-0.5 font-semibold tracking-[-0.03em] group-hover:text-accent-ink", i === 0 ? "text-[30px] leading-9" : "text-[24px] leading-9")}>{v}</dd><dd className="text-[12.5px] text-muted">{note}</dd></Link>))}
      </dl>

      {!!o.networks.length && <section className="mb-11"><SectionTitle aside={<Link className="link" to="/network">Explore all</Link>}>Networks to look at first</SectionTitle>
        <div className="grid gap-5 lg:grid-cols-[1.45fr_1fr_1fr]">{o.networks.slice(0, 3).map((n, i) => (
          <Link key={n.id} to={`/network?scope=network:${n.id}`} className={cx("group flex flex-col rounded-[14px] transition-shadow", i === 0 ? "border border-line bg-surface p-4 hover:shadow-[var(--shadow-glass)]" : "border border-transparent p-4 hover:border-line hover:bg-surface")}>
            <div className="flex items-start justify-between gap-3"><div><div className="font-semibold">{n.label}</div><div className="text-[12.5px] text-muted"><span className="mono">{n.id}</span>, {plural(n.size, "party", "parties")}</div></div><Score value={n.mean_score} band={n.band} label /></div>
            <div className="my-auto py-1"><Thumb t={n.thumb} tall /></div>
            <p className="text-[12.5px] text-soft">{n.sources ? <>{brief(n.inbound_value)} arrived from {plural(n.sources, "outside account")}, then {plural(n.transfers, "internal transfer")} moved {brief(n.internal_value)}.</> : <>{plural(n.transfers, "internal transfer")} moved {brief(n.internal_value)} between members. Nothing came from outside.</>}</p>
          </Link>))}</div></section>}

      <div className="mb-11 grid gap-x-12 gap-y-9 lg:grid-cols-[1.5fr_1fr]">
        <section><SectionTitle aside={<span className="flex gap-4"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-[var(--high)]" />Scoring 50+</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-[var(--series-other)]" />Other</span></span>}>Settled value by day</SectionTitle>
          <div className="h-[212px]"><ResponsiveContainer><BarChart data={o.activity} margin={{ top: 6, right: 0, bottom: 0, left: 0 }} barCategoryGap={1.5}>
            <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="date" tickFormatter={day} minTickGap={52} tickLine={false} axisLine={{ stroke: "var(--line)" }} tick={{ fontSize: 11.5, fill: "var(--muted)" }} /><YAxis tickFormatter={(v) => brief(v)} width={58} tickLine={false} axisLine={false} tick={{ fontSize: 11.5, fill: "var(--muted)" }} />
            <Tooltip cursor={{ fill: "var(--sunken)" }} content={({ active, payload }) => { const d = payload?.[0]?.payload; return active && d ? <ChartTip title={day(d.date)} rows={[["Scoring 50+", money(d.flagged), "var(--high)"], ["Other", money(d.other), "var(--series-other)"], ["Transfers", `${d.count}`]]} /> : null; }} />
            <Bar dataKey="other" stackId="a" fill="var(--series-other)" isAnimationActive={false} /><Bar dataKey="flagged" stackId="a" fill="var(--high)" radius={[2, 2, 0, 0]} isAnimationActive={false} onClick={(d) => go(`/transactions?date_from=${(d as unknown as { date: string }).date}&date_to=${(d as unknown as { date: string }).date}`)} className="cursor-pointer" />
          </BarChart></ResponsiveContainer></div></section>
        <section><SectionTitle>Accounts by risk band</SectionTitle><RiskField data={o} /></section>
      </div>

      <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[1fr_1.8fr]">
        <div className="min-w-0 space-y-9"><section><SectionTitle aside={<Link className="link" to="/alerts">All alerts</Link>}>High-priority alerts</SectionTitle>
          {o.alerts.length ? <ol>{o.alerts.map((a) => <li key={a.id} className="border-t border-line first:border-0"><Link to={`/alerts?open=${a.id}`} className="group block py-2.5"><span className="flex justify-between gap-3"><span className="truncate font-medium group-hover:underline">{a.account.name}</span><Score value={a.risk_score} band={a.band} /></span><span className="line-clamp-2 text-[12.5px] text-muted">{a.summary}</span></Link></li>)}</ol> : <p className="text-muted">No alerts are waiting for review.</p>}</section>
          <section><SectionTitle aside={<Link className="link" to="/investigations">Workspace</Link>}>Investigations by status</SectionTitle>
            {total ? <><div className="flex h-[10px] gap-[2px]">{open.map(([s, n]) => <i key={s} className="rounded-[3px]" style={{ width: `${(n / total) * 100}%`, background: tone[s] }} />)}</div><ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1">{open.map(([s, n]) => <li key={s} className="flex items-center gap-2 text-[12.5px]"><i className="size-2.5 rounded-[3px]" style={{ background: tone[s] }} />{s}<b className="num font-semibold">{n}</b></li>)}</ul></> : <p className="text-muted">No investigations yet. Open one from any alert, account or trail.</p>}</section></div>
        <section className="min-w-0"><SectionTitle aside={<Link className="link" to="/transactions?sort=score">All transactions</Link>}>Latest suspicious transfers</SectionTitle><div className="sheet overflow-hidden">{o.recent.length ? <TxnTable items={o.recent} compact /> : <Empty title="No transfers score 50 or more" />}</div></section>
      </div>
    </>
  );
}
