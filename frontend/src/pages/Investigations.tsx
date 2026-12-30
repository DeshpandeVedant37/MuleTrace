import { Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { cx, Empty, Failure, PageHead, Rows, Status } from "../components/ui";
import { useWorkbench } from "../components/Workbench";
import { useApi } from "../lib/api";
import { brief, plural, stamp } from "../lib/format";
import type { InvestigationSummary } from "../lib/types";

export const STATUSES = ["New", "Under Review", "Escalated", "Resolved", "Closed"];
export default function Investigations() {
  const { data, error, reload } = useApi<InvestigationSummary[]>("/investigations");
  const { investigate } = useWorkbench();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const go = useNavigate();
  const rows = data?.filter((i) => (!status || i.status === status) && (i.title + i.id).toLowerCase().includes(q.trim().toLowerCase()));
  const start = <button className="btn btn-primary" onClick={() => investigate({})}><Plus size={15} />New investigation</button>;
  return (
    <>
      <PageHead title="Investigations" note="Cases keep their accounts, transactions, notes and history until the demo data is reset.">{start}</PageHead>
      {error ? <Failure error={error} retry={reload} /> : !rows ? <div className="sheet"><Rows /></div> : !data!.length ? <div className="sheet"><Empty title="No investigations yet">Convert an alert, or add accounts and trails from anywhere in MuleTrace.</Empty></div> : <>
        <div className="mb-3 flex flex-wrap items-center gap-2"><div className="mr-auto flex flex-wrap gap-1">{["", ...STATUSES].map((s) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)} className={cx("rounded-[9px] px-3 py-1.5", status === s ? "bg-ink font-medium text-canvas" : "text-soft hover:bg-sunken")}>{s || "All"} <span className="num opacity-65">{s ? data!.filter((i) => i.status === s).length : data!.length}</span></button>)}</div><input className="field !w-[230px]" aria-label="Search investigations" placeholder="Title or case ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="sheet overflow-hidden">{rows.length ? <div className="overflow-x-auto"><table className="data"><thead><tr><th>Case</th><th>Status</th><th>Priority</th><th>Contents</th><th style={{ textAlign: "right" }}>Value attached</th><th>Updated</th></tr></thead><tbody>{rows.map((i) => <tr key={i.id} className="row" tabIndex={0} onClick={() => go(`/investigations/${i.id}`)} onKeyDown={(e) => e.key === "Enter" && go(`/investigations/${i.id}`)}><td className="max-w-[420px]"><span className="block truncate font-medium">{i.title}</span><span className="mono text-muted">{i.id}</span></td><td><Status value={i.status} /></td><td><Status value={i.priority} /></td><td className="text-soft">{plural(i.account_count, "account")}, {plural(i.transaction_count, "transaction")}, {plural(i.note_count, "note")}</td><td className="num text-right">{brief(i.value)}</td><td className="mono whitespace-nowrap text-soft">{stamp(i.updated_at)}</td></tr>)}</tbody></table></div> : <Empty title="No cases match" />}</div></>}
    </>
  );
}
