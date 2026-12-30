import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Empty, Failure, PageHead, Rows, useToast } from "../components/ui";
import { download, invalidate, send, useApi } from "../lib/api";
import { stamp } from "../lib/format";
import type { InvestigationSummary, Report } from "../lib/types";

export default function Reports() {
  const { data, error, reload } = useApi<Report[]>("/reports");
  const { data: cases } = useApi<InvestigationSummary[]>("/investigations");
  const ready = cases?.filter((c) => c.account_count) ?? [];
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const chosen = target || ready[0]?.id || "";
  const get = async (r: Report, open = false) => { try { await download(`/reports/${r.id}/download`, `${r.id}_${r.investigation_id}.pdf`, open); } catch (e) { toast((e as Error).message, "error"); } };
  const make = async () => { setBusy(true); try { const r = await send<Report>("POST", `/investigations/${chosen}/report`); invalidate(); toast(`${r.id} is ready`); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); } };
  return (
    <>
      <PageHead title="Reports" note="Each PDF is a fixed snapshot of a case. The SHA-256 fingerprint shows whether a copy has been altered.">
        {!!ready.length && <><select className="field !w-[300px]" aria-label="Case to report on" value={chosen} onChange={(e) => setTarget(e.target.value)}>{ready.map((c) => <option key={c.id} value={c.id}>{c.id}: {c.title}</option>)}</select><button className="btn btn-primary" disabled={busy} onClick={make}>{busy ? "Generating…" : "Generate report"}</button></>}</PageHead>
      <div className="sheet overflow-hidden">{error ? <Failure error={error} retry={reload} /> : !data ? <Rows /> : !data.length ? <Empty title="No reports yet" action={!ready.length && <Link className="btn btn-plain" to="/investigations">Go to Investigations</Link>}>{ready.length ? "Choose a case above to generate its first report." : "Open an investigation with at least one account, then generate its report."}</Empty> :
        <div className="overflow-x-auto"><table className="data"><thead><tr><th>Report</th><th>Case</th><th>Created</th><th style={{ textAlign: "right" }}>Pages</th><th style={{ textAlign: "right" }}>Size</th><th>SHA-256</th><th /></tr></thead><tbody>{data.map((r) => <tr key={r.id}><td><span className="flex items-center gap-2.5"><FileText size={16} className="shrink-0 text-muted" /><span><span className="block font-medium">{r.title}</span><span className="mono text-muted">{r.id}</span></span></span></td><td><Link className="link mono" to={`/investigations/${r.investigation_id}`}>{r.investigation_id}</Link></td><td className="mono whitespace-nowrap text-soft">{stamp(r.created_at)}</td><td className="num text-right">{r.pages}</td><td className="num text-right">{Math.round(r.size_bytes / 1024)} KB</td><td className="mono text-muted" title={r.sha256}>{r.sha256.slice(0, 16)}…</td><td><span className="flex justify-end gap-1"><button className="btn btn-quiet btn-sm" onClick={() => get(r, true)}>View</button><button className="btn btn-plain btn-sm" onClick={() => get(r)}><Download size={13} />Download</button></span></td></tr>)}</tbody></table></div>}</div>
    </>
  );
}
