import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AccountPicker } from "../components/AccountPicker";
import { TxnTable } from "../components/TxnTable";
import { cx, Empty, Failure, PageHead, Pager, Rows, useToast } from "../components/ui";
import { query, send, useApi } from "../lib/api";
import { brief, plural } from "../lib/format";
import type { AccountDetail, Txn } from "../lib/types";

interface Page { total: number; value: number; page: number; size: number; items: Txn[]; types: string[]; statuses: string[] }
const KEYS = ["q", "account", "type", "status", "band", "min_amount", "max_amount", "date_from", "date_to"];

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const sort = get("sort") || "timestamp", order = get("order") || "desc", page = Number(get("page") || 1);
  const set = (patch: Record<string, string>) => setParams((p) => { const n = new URLSearchParams(p); if (!("page" in patch)) n.delete("page"); for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k); return n; }, { replace: true });
  const [text, setText] = useState({ q: get("q"), min_amount: get("min_amount"), max_amount: get("max_amount") });
  useEffect(() => { const t = setTimeout(() => { if (Object.entries(text).some(([k, v]) => get(k) !== v)) set(text); }, 280); return () => clearTimeout(t); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const filters = Object.fromEntries(KEYS.map((k) => [k, get(k)]));
  const { data, previous, error, loading, reload } = useApi<Page>(`/transactions${query({ ...filters, sort, order, page, size: 25 })}`);
  const { data: account } = useApi<AccountDetail>(get("account") ? `/accounts/${get("account")}` : null);
  const view = data ?? previous, active = KEYS.some((k) => get(k));
  const toast = useToast();
  const exportCsv = async () => {
    try {
      const rows: Txn[] = [];
      for (let p = 1; ; p++) { const r = await send<Page>("GET", `/transactions${query({ ...filters, sort, order, page: p, size: 200 })}`); rows.push(...r.items); if (rows.length >= r.total || !r.items.length) break; }
      const cell = (v: unknown) => { const s = String(v); return `"${(/^[=+\-@\t]/.test(s) ? "'" + s : s).replaceAll('"', '""')}"`; };
      const csv = [["transaction_id", "sender_id", "sender_name", "receiver_id", "receiver_name", "amount", "timestamp", "type", "risk_score", "status"], ...rows.map((t) => [t.id, t.sender.id, t.sender.name, t.receiver.id, t.receiver.name, t.amount, t.timestamp, t.type, t.score, t.status])].map((r) => r.map(cell).join(",")).join("\r\n");
      const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
      Object.assign(document.createElement("a"), { href: url, download: "muletrace-transactions.csv" }).click();
      URL.revokeObjectURL(url); toast(`${plural(rows.length, "transaction")} exported`);
    } catch (e) { toast((e as Error).message, "error"); }
  };
  const L = "mb-1 block text-[12px] text-muted";
  return (
    <>
      <PageHead title="Transaction Forensics" note={view && !error ? `${plural(view.total, "transaction")}${active ? " match" : ""}, ${brief(view.value, true)} settled` : undefined}>
        {active && <button className="btn btn-quiet" onClick={() => { setText({ q: "", min_amount: "", max_amount: "" }); setParams({}, { replace: true }); }}>Clear filters</button>}<button className="btn btn-plain" onClick={exportCsv} disabled={!view?.total}><Download size={14} />Export CSV</button></PageHead>
      <div className="glass !z-20 mb-4 grid grid-cols-2 gap-3 p-3.5 lg:grid-cols-4 2xl:grid-cols-[1.5fr_1.4fr_repeat(3,1fr)_1.5fr_290px]">
        <label><span className={L}>Search</span><input className="field" placeholder="ID, name or narration" value={text.q} onChange={(e) => setText({ ...text, q: e.target.value })} /></label>
        <AccountPicker label="Account" value={account && account.id === get("account") ? account : null} onChange={(p) => set({ account: p?.id ?? "" })} />
        <label><span className={L}>Type</span><select className="field" value={get("type")} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>{view?.types.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label><span className={L}>Risk</span><select className="field" value={get("band")} onChange={(e) => set({ band: e.target.value })}><option value="">Any risk</option>{["Critical", "High", "Elevated", "Low"].map((t) => <option key={t}>{t}</option>)}</select></label>
        <label><span className={L}>Status</span><select className="field" value={get("status")} onChange={(e) => set({ status: e.target.value })}><option value="">Any status</option>{view?.statuses.map((t) => <option key={t}>{t}</option>)}</select></label>
        <div><span className={L}>Amount</span><div className="flex gap-1.5"><input className="field" type="number" min={0} aria-label="Minimum amount" placeholder="Min" value={text.min_amount} onChange={(e) => setText({ ...text, min_amount: e.target.value })} /><input className="field" type="number" min={0} aria-label="Maximum amount" placeholder="Max" value={text.max_amount} onChange={(e) => setText({ ...text, max_amount: e.target.value })} /></div></div>
        <div className="col-span-2 2xl:col-span-1"><span className={L}>Dates</span><div className="flex gap-1.5"><input className="field min-w-0 !px-2" type="date" aria-label="From date" value={get("date_from")} onChange={(e) => set({ date_from: e.target.value })} /><input className="field min-w-0 !px-2" type="date" aria-label="To date" value={get("date_to")} onChange={(e) => set({ date_to: e.target.value })} /></div></div>
      </div>
      <div className={cx("sheet overflow-hidden transition-opacity", loading && "opacity-70")}>{error ? <Failure error={error} retry={reload} /> : !view ? <Rows n={12} /> : view.items.length ? <><TxnTable items={view.items} sort={sort} order={order} onSort={(id) => set({ sort: id, order: sort === id && order === "desc" ? "asc" : "desc" })} /><Pager page={page} size={25} total={view.total} onPage={(p) => { set({ page: String(p) }); window.scrollTo({ top: 0 }); }} /></> : <Empty title="No transactions match these filters">Widen the dates or amounts, or clear the filters.</Empty>}</div>
    </>
  );
}
