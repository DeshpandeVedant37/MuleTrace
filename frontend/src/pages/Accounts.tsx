import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { cx, Empty, Failure, PageHead, Pager, PartyCell, Rows, Score, SortHead } from "../components/ui";
import { query, useApi } from "../lib/api";
import { money, plural, stamp } from "../lib/format";
import type { AccountRow } from "../lib/types";

export default function Accounts() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const sort = get("sort") || "score", order = get("order") || "desc", page = Number(get("page") || 1), kind = get("kind") || "bank_account";
  const set = (patch: Record<string, string>) => setParams((p) => { const n = new URLSearchParams(p); if (!("page" in patch)) n.delete("page"); for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k); return n; }, { replace: true });
  const [q, setQ] = useState(get("q"));
  useEffect(() => { const t = setTimeout(() => { if (q !== get("q")) set({ q }); }, 250); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, previous, error, loading, reload } = useApi<{ total: number; items: AccountRow[] }>(`/accounts${query({ q: get("q"), band: get("band"), signal: get("signal"), kind, sort, order, page, size: 25 })}`);
  const { data: settings } = useApi<{ signals: { id: string; title: string }[] }>("/settings");
  const view = data ?? previous, go = useNavigate();
  const head = (id: string, t: string, right = false) => <SortHead id={id} sort={sort} order={order} right={right} onSort={(x) => set({ sort: x, order: sort === x && order === "desc" ? "asc" : "desc" })}>{t}</SortHead>;
  return (
    <>
      <PageHead title="Account Intelligence" note="Scores combine rules, statistics and graph position. They set the order of review and say nothing about guilt." />
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="field !w-[250px]" aria-label="Search accounts" placeholder="Name, account, device or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field !w-[160px]" aria-label="Party type" value={kind} onChange={(e) => set({ kind: e.target.value })}><option value="bank_account">Bank accounts</option><option value="beneficiary">Beneficiaries</option><option value="merchant">Merchants</option></select>
        <select className="field !w-[130px]" aria-label="Risk band" value={get("band")} onChange={(e) => set({ band: e.target.value })}><option value="">Any risk</option>{["Critical", "High", "Elevated", "Low"].map((b) => <option key={b}>{b}</option>)}</select>
        <select className="field !w-[250px]" aria-label="Signal" value={get("signal")} onChange={(e) => set({ signal: e.target.value })}><option value="">Any signal</option>{settings?.signals.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
        {view && <span className="num ml-auto self-center text-muted">{plural(view.total, "account")}</span>}
      </div>
      <div className={cx("sheet overflow-hidden transition-opacity", loading && "opacity-70")}>{error ? <Failure error={error} retry={reload} /> : !view ? <Rows n={12} /> : !view.items.length ? <Empty title="No accounts match">Try another risk band or signal.</Empty> : <>
        <div className="overflow-x-auto"><table className="data"><thead><tr>{head("name", "Account")}{head("score", "Risk")}<th>Strongest signal</th>{head("in_amount", "Received", true)}{head("out_amount", "Sent", true)}{head("connected", "Connections", true)}{head("last_seen", "Last active")}<th>Network</th></tr></thead>
          <tbody>{view.items.map((a) => <tr key={a.id} className="row" onClick={() => go(`/accounts/${a.id}`)}><td className="max-w-[230px]"><PartyCell p={a} /></td><td><Score value={a.score} band={a.band} /></td><td className="text-soft">{a.lead_signal ?? <span className="text-muted">None</span>}{a.signal_count > 1 && <span className="text-muted"> and {a.signal_count - 1} more</span>}</td><td className="num text-right">{money(a.in_amount)}</td><td className="num text-right">{money(a.out_amount)}</td><td className="num text-right">{a.connected}</td><td className="mono whitespace-nowrap text-soft">{stamp(a.last_seen)}</td><td className="mono">{a.network ?? <span className="text-muted">None</span>}</td></tr>)}</tbody></table></div>
        <Pager page={page} size={25} total={view.total} onPage={(p) => set({ page: String(p) })} /></>}</div>
    </>
  );
}
