import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TxnTable } from "../components/TxnTable";
import { ChartTip, cx, Failure, Modal, Pager, PartyCell, Rows, Score, SectionTitle, Skeleton, Status, useToast } from "../components/ui";
import { useWorkbench } from "../components/Workbench";
import { invalidate, query, send, useApi } from "../lib/api";
import { brief, date, day, kindLabel, money, plural, stamp } from "../lib/format";
import type { AccountDetail, Signal, Txn } from "../lib/types";
import { InOut } from "./Network";

const METHOD: Record<string, [string, string, string]> = {
  rule: ["Rule-based detections", "Fixed, readable conditions applied to the ledger.", "var(--band-1)"],
  statistical: ["Statistical anomalies", "How unusual this account is beside its peers. The Isolation Forest is the only machine-learning component.", "var(--band-3)"],
  graph: ["Graph-derived indicators", "What the account's position and connections suggest.", "#5b6fb0"],
};

function SignalRow({ s, account }: { s: Signal; account: string }) {
  const { openTxn } = useWorkbench();
  const [open, setOpen] = useState(false);
  const [dispute, setDispute] = useState(false);
  const [why, setWhy] = useState("");
  const toast = useToast();
  const review = async (verdict: string, rationale = "") => { try { await send("PUT", `/accounts/${account}/signals/${s.id}/review`, { verdict, rationale }); invalidate(); setDispute(false); toast(verdict === "none" ? "Your review was removed" : `Finding ${verdict}`); } catch (e) { toast((e as Error).message, "error"); } };
  return (
    <article className="border-t border-line py-3.5">
      <div className="flex items-start justify-between gap-4"><h4 className={cx("font-medium", s.review?.verdict === "disputed" && "line-through decoration-muted")}>{s.title}</h4><span className="num shrink-0 text-muted"><b className="font-semibold text-ink">{s.points}</b> of {s.weight}</span></div>
      <div className="my-1.5 h-[3px] max-w-[260px] rounded-full bg-sunken"><div className="h-full rounded-full" style={{ width: `${s.strength * 100}%`, background: METHOD[s.category][2] }} /></div>
      <p className="max-w-[72ch] text-soft">{s.detail}</p>
      {s.caveat && <p className="mt-1 max-w-[72ch] text-[12.5px] text-muted">Consider: {s.caveat}</p>}
      {s.review && <p className="mt-2 border-l-2 border-accent pl-3 text-[12.5px]">{s.review.author} {s.review.verdict} this finding on {date(s.review.at)}{s.review.rationale && `: ${s.review.rationale}`} <button className="link ml-1" onClick={() => review("none")}>Remove</button></p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
        {!!(s.transactions.length || s.account_refs.length || s.facts.length) && <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide evidence" : s.transactions.length ? `Show evidence from ${plural(s.transactions.length, "transaction")}` : "Show evidence"}</button>}
        {!s.review && <><button className="link" onClick={() => review("supported")}>Support</button><button className="link" onClick={() => setDispute(true)}>Dispute</button></>}
      </div>
      {open && <div className="mt-3 space-y-3 rounded-xl bg-sunken p-3.5 text-[12.5px]"><dl className="flex flex-wrap gap-x-7 gap-y-2">{s.facts.map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="num font-medium">{v}</dd></div>)}</dl>
        {!!s.account_refs.length && <div><div className="mb-1 text-muted">Related accounts</div><div className="flex flex-wrap gap-x-4 gap-y-1">{s.account_refs.map((p) => <Link key={p.id} className="link" to={`/accounts/${p.id}`}>{p.name}</Link>)}</div></div>}
        {!!s.transactions.length && <div><div className="mb-1 text-muted">Transactions</div><div className="flex max-h-[120px] flex-wrap gap-x-3 gap-y-1 overflow-y-auto">{s.transactions.map((t) => <button key={t} className="mono link" onClick={() => openTxn(t)}>{t}</button>)}</div></div>}</div>}
      <Modal open={dispute} onClose={() => setDispute(false)} title={`Dispute: ${s.title}`} footer={<><button className="btn btn-quiet" onClick={() => setDispute(false)}>Cancel</button><button className="btn btn-primary" disabled={!why.trim()} onClick={() => review("disputed", why)}>Record dispute</button></>}>
        <label className="block"><span className="mb-1.5 block text-muted">Your reasoning is stored with the finding and printed in reports. The calculated score does not change.</span><textarea autoFocus className="field" rows={4} value={why} onChange={(e) => setWhy(e.target.value)} /></label></Modal>
    </article>
  );
}

export default function Account() {
  const { id = "" } = useParams();
  const { data: a, error, reload } = useApi<AccountDetail>(`/accounts/${id}`);
  const [page, setPage] = useState(1);
  const { data: tx, previous } = useApi<{ total: number; items: Txn[] }>(`/transactions${query({ account: id, page, size: 12 })}`);
  const { investigate } = useWorkbench();
  if (error) return <Failure error={error} retry={reload} />;
  if (!a || a.id !== id) return <div className="space-y-5" role="status" aria-label="Loading"><Skeleton className="h-16 w-1/2" /><Skeleton className="h-24" /><Skeleton className="h-80" /></div>;
  const txns = tx ?? previous;
  const shared = a.identifiers.filter((i) => i.shared_with.length);
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-5">
        <div><h1 className="text-[28px] font-semibold leading-tight tracking-[-0.026em]">{a.name}</h1><p className="mt-1 text-muted"><span className="mono text-soft">{a.id}</span>, {a.type}{a.bank && `, ${a.bank}`}{a.city && `, ${a.city}`}</p>
          <p className="text-muted">{a.opened_at && `Opened ${date(a.opened_at)}. `}{a.synthetic && "Synthetic account."}</p></div>
        <div className="flex flex-wrap gap-2"><Link className="btn btn-plain" to={`/network?scope=account:${a.id}`}>View in network</Link><Link className="btn btn-plain" to={`/trails?origin=${a.id}`}>Trace funds</Link><button className="btn btn-primary" onClick={() => investigate({ title: `Review of ${a.name}`, accounts: [a.id] })}>Investigate</button></div>
      </header>

      <section className="mb-9 grid items-center gap-x-12 gap-y-6 border-y border-line py-5 lg:grid-cols-[auto_1.5fr_1fr]" aria-label="Risk score">
        <div><div className="num text-[62px] font-semibold leading-none tracking-[-0.05em]">{Math.round(a.score)}</div><div className="mt-1"><span className="font-medium">{a.band} priority</span><span className="text-muted"> of 100</span></div></div>
        <div className="space-y-2.5">{a.breakdown.map((b) => <div key={b.category} className="grid grid-cols-[172px_1fr_74px] items-center gap-3"><span className="text-soft">{b.label}</span><span className="h-[9px] overflow-hidden rounded-[3px] bg-sunken" style={{ width: `${(b.cap / 55) * 100}%` }}><i className="block h-full" style={{ width: `${(b.points / b.cap) * 100}%`, background: METHOD[b.category][2] }} /></span><span className="num text-right text-muted"><b className="font-semibold text-ink">{b.points}</b> of {b.cap}</span></div>)}
          {a.breakdown.some((b) => b.raw > b.cap) && <p className="text-[12.5px] text-muted">Signals exceeded the cap in {a.breakdown.filter((b) => b.raw > b.cap).map((b) => b.label.toLowerCase()).join(" and ")}, so extra points were not counted.</p>}</div>
        <InOut a={a} />
      </section>

      <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[1.6fr_1fr]">
        <div className="min-w-0 space-y-8">{a.signals.length ? Object.entries(METHOD).map(([k, [title, text]]) => { const items = a.signals.filter((s) => s.category === k); return !!items.length && <section key={k}><h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2><p className="mb-2.5 text-[12.5px] text-muted">{text}</p>{items.map((s) => <SignalRow key={s.id} s={s} account={a.id} />)}</section>; }) :
          <section><SectionTitle>Signals</SectionTitle><p className="text-muted">{a.kind === "bank_account" ? "Nothing in this account's activity met a detection threshold." : `${kindLabel[a.kind]} parties receive from many payers by design, so behaviour rules do not apply to them.`}</p></section>}</div>
        <aside className="space-y-8">
          {(a.alert || a.network_info || !!a.investigations.length) && <section><SectionTitle>Open work</SectionTitle><ul className="space-y-2">
            {a.alert && <li className="flex justify-between gap-3"><Link className="link" to={`/alerts?open=${a.alert.id}`}>Alert {a.alert.id}</Link><Status value={a.alert.status} /></li>}{a.network_info && <li className="flex justify-between gap-3"><Link className="link" to={`/network?scope=network:${a.network_info.id}`}>Network {a.network_info.id}</Link><span className="text-muted">{a.network_info.label}</span></li>}
            {a.investigations.map((i) => <li key={i.id} className="flex justify-between gap-3"><Link className="link truncate" to={`/investigations/${i.id}`}>{i.title}</Link><Status value={i.status} /></li>)}</ul></section>}
          {a.daily.length > 0 && <section><SectionTitle aside={<span className="flex gap-3"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-accent" />In</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-elevated" />Out</span></span>}>Daily flow</SectionTitle><div className="h-[180px]"><ResponsiveContainer><BarChart data={a.daily.map((d) => ({ ...d, out: -d.outflow }))} stackOffset="sign" margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="date" tickFormatter={day} minTickGap={36} tickLine={false} axisLine={false} tick={{ fontSize: 11.5, fill: "var(--muted)" }} /><YAxis width={52} tickLine={false} axisLine={false} tickFormatter={(v) => brief(Math.abs(v))} tick={{ fontSize: 11.5, fill: "var(--muted)" }} /><ReferenceLine y={0} stroke="var(--muted)" />
            <Tooltip cursor={{ fill: "var(--sunken)" }} content={({ active, payload }) => { const d = payload?.[0]?.payload; return active && d ? <ChartTip title={day(d.date)} rows={[["In", money(d.inflow), "var(--accent)"], ["Out", money(d.outflow), "var(--elevated)"]]} /> : null; }} />
            <Bar dataKey="inflow" stackId="a" fill="var(--accent)" radius={[2, 2, 0, 0]} maxBarSize={22} isAnimationActive={false} /><Bar dataKey="out" stackId="a" fill="var(--elevated)" radius={[2, 2, 0, 0]} maxBarSize={22} isAnimationActive={false} /></BarChart></ResponsiveContainer></div><p className="text-[12.5px] text-muted">Only days with activity are drawn.</p></section>}
          <section><SectionTitle>Devices and phones</SectionTitle>{a.identifiers.length ? <ul className="space-y-2.5">{a.identifiers.map((i) => <li key={i.id}><div className="flex justify-between gap-3"><span className="mono">{i.label}</span><span className="text-muted">{kindLabel[i.kind]}</span></div>{i.shared_with.length ? <div className="text-[12.5px] text-soft">Also used by {i.shared_with.map((p, n) => <span key={p.id}>{n > 0 && ", "}<Link className="link" to={`/accounts/${p.id}`}>{p.name}</Link></span>)}</div> : <div className="text-[12.5px] text-muted">Not shared</div>}</li>)}</ul> : <p className="text-muted">No identifiers are recorded.</p>}{!!shared.length && <p className="mt-2 text-[12.5px] text-muted">Shared identifiers are common in families and small firms.</p>}</section>
          <section><SectionTitle aside={plural(a.connected, "connection")}>Main counterparties</SectionTitle><div className="space-y-2">{a.counterparties.slice(0, 8).map((c) => <div key={c.id} className="flex items-center justify-between gap-3"><PartyCell p={c} /><span className="flex shrink-0 items-center gap-4"><span className="num text-right text-[12.5px] leading-tight text-muted">{c.in_amount > 0 && <span className="block">{brief(c.in_amount)} in</span>}{c.out_amount > 0 && <span className="block">{brief(c.out_amount)} out</span>}</span>{c.kind === "bank_account" && <Score value={c.score} band={c.band} />}</span></div>)}</div></section>
          <section><SectionTitle>Activity</SectionTitle><dl className="space-y-1.5">{[["First observed", stamp(a.first_seen)], ["Last observed", stamp(a.last_seen)], ["Betweenness", a.centrality.betweenness.toFixed(4)], ["Degree centrality", a.centrality.degree.toFixed(4)], ...(a.anomaly ? [["Anomaly rank", `above ${(a.anomaly.percentile * 100).toFixed(0)}% of accounts`]] : [])].map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="num text-right">{v}</dd></div>)}</dl></section>
        </aside>
      </div>
      <section className="mt-10"><SectionTitle aside={<Link className="link" to={`/transactions?account=${a.id}`}>Filter in Transaction Forensics</Link>}>Transaction history</SectionTitle><div className="sheet overflow-hidden">{txns ? <><TxnTable items={txns.items} /><Pager page={page} size={12} total={txns.total} onPage={setPage} /></> : <Rows />}</div></section>
    </>
  );
}
