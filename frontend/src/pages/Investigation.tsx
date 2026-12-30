import { FileText, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AccountPicker } from "../components/AccountPicker";
import { TxnTable } from "../components/TxnTable";
import { cx, Empty, Failure, Modal, PartyCell, Score, SectionTitle, Skeleton, Status, useToast } from "../components/ui";
import { useWorkbench } from "../components/Workbench";
import { download, invalidate, send, useApi } from "../lib/api";
import { money, plural, stamp } from "../lib/format";
import type { Investigation as Case, Report } from "../lib/types";
import { STATUSES } from "./Investigations";

const KIND: Record<string, [string, string]> = { transaction: ["Transactions", "var(--band-1)"], alert: ["Alerts", "var(--critical)"], note: ["Notes", "var(--elevated)"], history: ["Case history", "var(--low)"] };

export default function Investigation() {
  const { id = "" } = useParams();
  const { data: c, previous, error, reload } = useApi<Case>(`/investigations/${id}`);
  const { data: reports } = useApi<Report[]>(`/reports?investigation_id=${id}`);
  const inv = c ?? (previous?.id === id ? previous : undefined);
  const [tab, setTab] = useState<"timeline" | "accounts" | "transactions">("timeline");
  const [kinds, setKinds] = useState(new Set(Object.keys(KIND)));
  const draftKey = `mt-note-${id}`;
  const [note, setNote] = useState(() => localStorage.getItem(draftKey) ?? "");
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null);
  const [edit, setEdit] = useState<{ title: string; description: string } | null>(null);
  const [txnId, setTxnId] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { openTxn } = useWorkbench();
  useEffect(() => { note ? localStorage.setItem(draftKey, note) : localStorage.removeItem(draftKey); }, [note, draftKey]);
  if (error) return <Failure error={error} retry={reload} />;
  if (!inv) return <div className="space-y-5" role="status" aria-label="Loading"><Skeleton className="h-14 w-1/2" /><Skeleton className="h-96" /></div>;
  const base = `/investigations/${id}`;
  const run = async (f: () => Promise<unknown>, done?: string) => { setBusy(true); try { await f(); invalidate(); if (done) toast(done); return true; } catch (e) { toast((e as Error).message, "error"); return false; } finally { setBusy(false); } };
  const report = () => run(async () => { const r = await send<Report>("POST", `${base}/report`); await download(`/reports/${r.id}/download`, `${r.id}_${id}.pdf`); }, "Report generated and downloaded");
  const events = inv.timeline.filter((e) => kinds.has(e.kind));
  const remove = (kind: string, ref: string) => <button className="icon-btn" aria-label={`Remove ${ref}`} title="Remove from case" disabled={busy} onClick={(e) => { e.stopPropagation(); run(() => send("DELETE", `${base}/${kind}/${ref}`), `${ref} removed`); }}><X size={14} /></button>;
  let lastDay = "";
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-5">
        <div className="max-w-[72ch]"><div className="mono mb-1 text-muted">{inv.id}</div><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.024em]">{inv.title}<button className="icon-btn ml-1 !inline-grid align-middle" aria-label="Edit title and description" onClick={() => setEdit({ title: inv.title, description: inv.description })}><Pencil size={14} /></button></h1>
          {inv.description && <p className="mt-1.5 whitespace-pre-wrap text-soft">{inv.description}</p>}<p className="mt-1.5 text-[12.5px] text-muted">Opened by {inv.created_by} on {stamp(inv.created_at)}. Updated {stamp(inv.updated_at)}. {money(inv.value)} attached.</p></div>
        <div className="flex flex-wrap items-end gap-2">
          <label><span className="mb-1 block text-[12px] text-muted">Status</span><select className="field !w-[140px]" value={inv.status} disabled={busy} onChange={(e) => run(() => send("PATCH", base, { status: e.target.value }), `Status set to ${e.target.value}`)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label><span className="mb-1 block text-[12px] text-muted">Priority</span><select className="field !w-[110px]" value={inv.priority} disabled={busy} onChange={(e) => run(() => send("PATCH", base, { priority: e.target.value }), `Priority set to ${e.target.value}`)}>{["Low", "Medium", "High", "Critical"].map((s) => <option key={s}>{s}</option>)}</select></label>
          <button className="btn btn-primary" disabled={busy || !inv.account_count} title={inv.account_count ? undefined : "Attach an account first"} onClick={report}><FileText size={14} />{busy ? "Working…" : "Generate report"}</button></div>
      </header>
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-[1.75fr_1fr]">
        <section className="min-w-0">
          <div className="mb-3 flex gap-1 border-b border-line" role="tablist">{([["timeline", "Evidence timeline", inv.timeline.length], ["accounts", "Accounts", inv.account_count], ["transactions", "Transactions", inv.transaction_count]] as const).map(([k, t, n]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx("-mb-px border-b-2 px-3 py-2", tab === k ? "border-ink font-medium" : "border-transparent text-muted hover:text-ink")}>{t} <span className="num text-muted">{n}</span></button>)}</div>
          {tab === "timeline" && <><div className="mb-3 flex flex-wrap gap-2">{Object.entries(KIND).map(([k, [t, col]]) => <button key={k} aria-pressed={kinds.has(k)} onClick={() => setKinds((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; })} className={cx("flex items-center gap-2 rounded-full border border-line px-3 py-1 text-[12.5px]", kinds.has(k) ? "bg-surface" : "text-muted opacity-60")}><i className="size-2 rounded-full" style={{ background: col }} />{t}</button>)}</div>
            {events.length ? <ol className="max-h-[720px] overflow-y-auto pr-2">{events.map((e, i) => { const [d, t] = stamp(e.at).split(", "); const head = d !== lastDay; lastDay = d; return (
              <li key={i} className="grid grid-cols-[58px_16px_1fr] gap-2"><span className="mono pt-[7px] leading-tight text-muted">{head && <b className="block font-medium text-ink">{d}</b>}{t}</span><span className="relative"><i className="absolute inset-y-0 left-[7px] w-px bg-line" /><i className="absolute left-[3px] top-[11px] size-[9px] rounded-full ring-3 ring-[var(--canvas)]" style={{ background: KIND[e.kind][1] }} /></span>
                <div className="min-w-0 py-1.5">{e.kind === "transaction" ? <button className="text-left hover:underline" onClick={() => openTxn(e.ref)}>{e.title}</button> : e.kind === "alert" ? <Link className="hover:underline" to={`/alerts?open=${e.ref}`}>{e.title}</Link> : <span>{e.title}</span>}<p className="whitespace-pre-wrap text-[12.5px] text-muted">{e.kind === "transaction" && <span className="mono">{e.ref}, </span>}{e.detail}</p></div></li>); })}</ol> : <Empty title="Nothing on the timeline">Attach evidence or turn on another category above.</Empty>}</>}
          {tab === "accounts" && <><div className="mb-3 max-w-[340px]"><AccountPicker label="Attach an account" value={null} onChange={(p) => p && run(() => send("POST", `${base}/attachments`, { accounts: [p.id] }), `${p.name} attached`)} /></div>
            <div className="sheet overflow-hidden">{inv.accounts.length ? <div className="overflow-x-auto"><table className="data"><thead><tr><th>Account</th><th>Risk</th><th>Strongest signal</th><th style={{ textAlign: "right" }}>Received</th><th style={{ textAlign: "right" }}>Sent</th><th /></tr></thead><tbody>{inv.accounts.map((a) => <tr key={a.id}><td><PartyCell p={a} /></td><td><Score value={a.score} band={a.band} /></td><td className="text-soft">{a.lead_signal ?? "None"}</td><td className="num text-right">{money(a.in_amount)}</td><td className="num text-right">{money(a.out_amount)}</td><td>{remove("accounts", a.id)}</td></tr>)}</tbody></table></div> : <Empty title="No accounts attached">Search for one above, or add accounts from the network view.</Empty>}</div></>}
          {tab === "transactions" && <><form className="mb-3 flex max-w-[380px] items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => send("POST", `${base}/attachments`, { transactions: [txnId.trim()] }), `${txnId.trim()} attached`)) setTxnId(""); }}><label className="flex-1"><span className="mb-1 block text-[12px] text-muted">Attach a transaction by ID</span><input className="field mono" placeholder="TXN-2612-01234" value={txnId} onChange={(e) => setTxnId(e.target.value)} /></label><button className="btn btn-plain" disabled={busy || !txnId.trim()}>Attach</button></form>
            <div className="sheet max-h-[720px] overflow-auto">{inv.transactions.length ? <TxnTable items={inv.transactions} compact action={(t) => remove("transactions", t.id)} /> : <Empty title="No transactions attached">Add them from Transaction Forensics, a money trail or an alert.</Empty>}</div></>}
        </section>
        <aside className="space-y-8">
          <section><SectionTitle aside={plural(inv.note_count, "note")}>Analyst notes</SectionTitle>
            <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => send("POST", `${base}/notes`, { body: note }), "Note saved")) setNote(""); }}><textarea className="field" rows={4} maxLength={5000} aria-label="New note" placeholder="Record what you checked and what you concluded" value={note} onChange={(e) => setNote(e.target.value)} /><div className="mt-2 flex items-center justify-between"><span className="text-[12.5px] text-muted">{note ? "Draft kept in this browser" : ""}</span><button className="btn btn-primary btn-sm" disabled={busy || !note.trim()}>Save note</button></div></form>
            <ul className="mt-3 space-y-3">{[...inv.notes].reverse().map((n) => <li key={n.id} className="border-t border-line pt-3">{editing?.id === n.id ? <><textarea className="field" rows={4} aria-label="Edit note" value={editing.body} onChange={(e) => setEditing({ id: n.id, body: e.target.value })} /><div className="mt-2 flex justify-end gap-2"><button className="btn btn-quiet btn-sm" onClick={() => setEditing(null)}>Cancel</button><button className="btn btn-plain btn-sm" disabled={busy || !editing.body.trim()} onClick={async () => { if (await run(() => send("PUT", `${base}/notes/${n.id}`, { body: editing.body }), "Note updated")) setEditing(null); }}>Save changes</button></div></> : <><p className="whitespace-pre-wrap break-words">{n.body}</p><div className="mt-1 flex justify-between text-[12.5px] text-muted"><span>{n.author}, {stamp(n.created_at)}{n.updated_at && " (edited)"}</span><button className="link" onClick={() => setEditing({ id: n.id, body: n.body })}>Edit</button></div></>}</li>)}</ul></section>
          <section><SectionTitle>Reports</SectionTitle>{reports?.length ? <ul className="space-y-2">{reports.map((r) => <li key={r.id} className="flex items-center justify-between gap-3"><button className="link mono" onClick={() => run(() => download(`/reports/${r.id}/download`, `${r.id}_${id}.pdf`))}>{r.id}</button><span className="text-[12.5px] text-muted">{plural(r.pages, "page")}, {stamp(r.created_at)}</span></li>)}</ul> : <p className="text-muted">No report has been generated for this case.</p>}</section>
          {!!inv.alerts.length && <section><SectionTitle>Alerts on these accounts</SectionTitle><ul className="space-y-2">{inv.alerts.slice(0, 10).map((a) => <li key={a.id} className="flex justify-between gap-3"><Link className="truncate hover:underline" to={`/alerts?open=${a.id}`}>{a.account.name}</Link><Status value={a.status} /></li>)}</ul></section>}
        </aside>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit case details" footer={<><button className="btn btn-quiet" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || (edit?.title.trim().length ?? 0) < 3} onClick={async () => { if (await run(() => send("PATCH", base, edit), "Case details saved")) setEdit(null); }}>Save changes</button></>}>
        {edit && <div className="space-y-3"><label className="block"><span className="mb-1 block text-muted">Title</span><input className="field" maxLength={160} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label><label className="block"><span className="mb-1 block text-muted">Description</span><textarea className="field" rows={5} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label></div>}</Modal>
    </>
  );
}
