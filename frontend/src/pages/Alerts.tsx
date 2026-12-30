import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { cx, Empty, Failure, Flow, Inspector, Modal, PageHead, PartyCell, Rows, Score, Status, useToast } from "../components/ui";
import { useWorkbench } from "../components/Workbench";
import { invalidate, query, send, useApi } from "../lib/api";
import { plural, stamp } from "../lib/format";
import type { Alert, AlertDetail } from "../lib/types";

const TABS = ["", "New", "Escalated", "Reviewed", "Dismissed", "Converted"];

export default function Alerts() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "", open = params.get("open"), band = params.get("band") ?? "", category = params.get("category") ?? "", sort = params.get("sort") ?? "risk_score";
  const [q, setQ] = useState("");
  const set = useCallback((k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); v ? n.set(k, v) : n.delete(k); return n; }, { replace: true }), [setParams]);
  const { data, previous, error, reload } = useApi<{ items: Alert[]; total: number; counts: Record<string, number> }>(`/alerts${query({ status, band, category, sort, q })}`);
  const view = data ?? previous, counts = view?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <>
      <PageHead title={counts.New ? `${plural(counts.New, "alert")} waiting for review` : "Alerts"} note="Each alert is raised by one lead signal and carries every other signal as evidence. An alert is a prompt to look, not a conclusion." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-auto flex flex-wrap gap-1" role="tablist" aria-label="Alert status">{TABS.map((t) => <button key={t} role="tab" aria-selected={status === t} onClick={() => set("status", t)} className={cx("rounded-[9px] px-3 py-1.5", status === t ? "bg-ink font-medium text-canvas" : "text-soft hover:bg-sunken")}>{t || "All"} <span className="num opacity-65">{t ? counts[t] ?? 0 : all}</span></button>)}</div>
        <input className="field !w-[170px]" placeholder="Account, name or alert ID" aria-label="Search alerts" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field !w-[140px]" aria-label="Detection method" value={category} onChange={(e) => set("category", e.target.value)}><option value="">All methods</option><option value="rule">Rule-based</option><option value="statistical">Statistical</option><option value="graph">Graph-derived</option></select>
        <select className="field !w-[115px]" aria-label="Risk band" value={band} onChange={(e) => set("band", e.target.value)}><option value="">Any risk</option>{["Critical", "High", "Elevated"].map((b) => <option key={b}>{b}</option>)}</select>
        <select className="field !w-[132px]" aria-label="Sort alerts" value={sort} onChange={(e) => set("sort", e.target.value)}><option value="risk_score">Highest risk</option><option value="detected_at">Most recent</option></select>
      </div>
      <div className="sheet overflow-hidden">{error ? <Failure error={error} retry={reload} /> : !view ? <Rows /> : !view.items.length ? <Empty title="No alerts match">Change the filters, or lower the alert threshold in Settings to raise more.</Empty> :
        <div className="overflow-x-auto"><table className="data"><thead><tr><th>Alert</th><th>Account</th><th>Why it was raised</th><th>Risk</th><th>Detected</th><th>Status</th></tr></thead>
          <tbody>{view.items.map((a) => <tr key={a.id} tabIndex={0} className={cx("row", open === a.id && "on")} onClick={() => set("open", a.id)} onKeyDown={(e) => e.key === "Enter" && set("open", a.id)}>
            <td className="mono whitespace-nowrap">{a.id}</td><td className="max-w-[190px]"><PartyCell p={a.account} link={false} /></td><td className="min-w-[300px]"><span className="font-medium">{a.detection_type}</span><span className="line-clamp-2 text-[12.5px] text-muted">{a.summary}</span></td><td><Score value={a.risk_score} band={a.band} /></td><td className="mono whitespace-nowrap text-soft">{stamp(a.detected_at)}</td><td><Status value={a.status} /></td></tr>)}</tbody></table></div>}</div>
      <AlertPanel id={open} onClose={() => set("open", null)} />
    </>
  );
}

function AlertPanel({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: a, error, reload } = useApi<AlertDetail>(id ? `/alerts/${id}` : null);
  const { txn, openTxn, closeTxn } = useWorkbench();
  const [dismiss, setDismiss] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const toast = useToast(), go = useNavigate();
  useEffect(() => { closeTxn(); setReason(""); setMore(false); }, [id, closeTxn]);
  const act = async (action: string, done: string) => {
    setBusy(true);
    try {
      const r = await send<AlertDetail>("POST", `/alerts/${id}/action`, { action, reason });
      invalidate(); setDismiss(false); setReason(""); toast(done);
      if (action === "convert") go(`/investigations/${r.investigation_id}`);
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const btn = "btn btn-plain btn-sm";
  return (
    <>
      <Inspector open={!!id && !txn} onClose={onClose} title={a ? <><div className="mono text-muted">{a.id}</div><Link to={`/accounts/${a.account.id}`} className="block truncate text-[17px] font-semibold leading-tight hover:underline">{a.account.name}</Link><div className="mono text-muted">{a.account.id}</div></> : <span className="mono">{id}</span>}
        footer={a && (a.status === "Converted" ? <Link className="btn btn-primary btn-sm" to={`/investigations/${a.investigation_id}`}>Open {a.investigation_id}</Link> : <>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act("convert", "Alert converted to an investigation")}>Convert to investigation</button>
          {a.status !== "Reviewed" && a.status !== "Dismissed" && <button className={btn} disabled={busy} onClick={() => act("review", `${a.id} marked as reviewed`)}>Mark reviewed</button>}
          {a.status !== "Escalated" && a.status !== "Dismissed" && <button className={btn} disabled={busy} onClick={() => act("escalate", `${a.id} escalated`)}>Escalate</button>}
          {a.status !== "Dismissed" ? <button className={btn} disabled={busy} onClick={() => setDismiss(true)}>Dismiss</button> : <button className={btn} disabled={busy} onClick={() => act("reopen", `${a.id} reopened`)}>Reopen</button>}</>)}>
        {error ? <Failure error={error} retry={reload} /> : !a ? <Rows /> : <>
          <div className="mb-4 flex items-center justify-between"><Score value={a.risk_score} band={a.band} size="lg" label /><Status value={a.status} /></div>
          {a.status_reason && <p className="mb-4 border-l-2 border-line pl-3 text-soft">Reason given: {a.status_reason}</p>}
          <h3 className="mb-1 font-semibold">Why this was raised</h3><p className="mb-1">{a.summary}</p><p className="text-[12.5px] text-muted">Latest supporting activity {stamp(a.detected_at)}</p>
          <h3 className="mb-2 mt-5 font-semibold">Supporting evidence</h3>
          {a.evidence.map((e) => <details key={e.id} className="group border-t border-[var(--glass-rim)] py-2"><summary className="flex list-none justify-between gap-3"><span>{e.title}<span className="block text-[12px] text-muted">{e.category_label}</span></span><span className="num text-muted">+{e.points}</span></summary><p className="mt-1.5 text-[12.5px] text-soft">{e.detail}</p>{e.caveat && <p className="mt-1 text-[12.5px] text-muted">Consider: {e.caveat}</p>}</details>)}
          {!!a.connected_accounts.length && <><h3 className="mb-2 mt-5 font-semibold">Connected accounts</h3><div className="space-y-1.5">{a.connected_accounts.slice(0, more ? 99 : 6).map((p) => <Link key={p.id} to={`/accounts/${p.id}`} className="flex justify-between gap-3 hover:underline"><span className="truncate">{p.name}</span><Score value={p.score} band={p.band} /></Link>)}</div></>}
          <h3 className="mb-1 mt-5 font-semibold">Supporting transactions</h3><div className="-mx-2">{a.transactions.slice(0, more ? 300 : 6).map((t) => <Flow key={t.id} from={t.sender.name} to={t.receiver.name} amount={t.amount} at={t.timestamp} onClick={() => openTxn(t.id)} />)}</div>
          {(a.transactions.length > 6 || a.connected_accounts.length > 6) && <button className="link mt-1" onClick={() => setMore(!more)}>{more ? "Show less" : `Show all ${plural(a.transactions.length, "transaction")} and ${plural(a.connected_accounts.length, "account")}`}</button>}
          <div className="mt-4 flex gap-2"><Link className={btn} to={`/network?scope=account:${a.account.id}`}>See in network</Link><Link className={btn} to={`/trails?origin=${a.account.id}`}>Trace funds</Link></div>
        </>}
      </Inspector>
      <Modal open={dismiss} onClose={() => setDismiss(false)} title={`Dismiss ${id}`} footer={<><button className="btn btn-quiet" onClick={() => setDismiss(false)}>Cancel</button><button className="btn btn-danger" disabled={busy || reason.trim().length < 5} onClick={() => act("dismiss", `${id} dismissed`)}>Dismiss alert</button></>}>
        <label className="block"><span className="mb-1.5 block text-muted">Record why this activity has an acceptable explanation. The reason stays on the alert.</span><textarea autoFocus className="field" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: verified as a registered savings circle organiser" /></label>
      </Modal>
    </>
  );
}
