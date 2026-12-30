/* App-wide tools: the transaction inspector and the "add to investigation" dialog. */
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { invalidate, send, useApi } from "../lib/api";
import { fullStamp, money, plural } from "../lib/format";
import type { AccountRow, Investigation, InvestigationSummary, TxnDetail } from "../lib/types";
import { Failure, Facts, Flow, Inspector, Modal, Rows, Score, Segmented, Status, useToast } from "./ui";

interface Draft { title?: string; description?: string; accounts?: string[]; transactions?: string[] }
interface Bench { openTxn: (id: string) => void; closeTxn: () => void; txn: string | null; investigate: (d: Draft) => void }
const Ctx = createContext<Bench>(null!);
export const useWorkbench = () => useContext(Ctx);

const Side = ({ title, a }: { title: string; a: AccountRow }) => (
  <div className="min-w-0 flex-1"><div className="text-[12px] text-muted">{title}</div><Link to={`/accounts/${a.id}`} className="block truncate font-medium hover:underline">{a.name}</Link>
    <div className="mono text-muted">{a.id}</div><div className="mt-1 text-[12.5px] text-muted">{a.type}{a.city && `, ${a.city}`}</div><div className="mt-1"><Score value={a.score} band={a.band} label /></div></div>
);
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section className="mt-5"><h3 className="mb-1.5 font-semibold">{title}</h3>{children}</section>;

function TxnInspector() {
  const { txn, closeTxn, openTxn, investigate } = useWorkbench();
  const { data: t, error, reload } = useApi<TxnDetail>(txn ? `/transactions/${txn}` : null);
  const list = (items: TxnDetail["previous"], none: string) => items.length ? <div className="-mx-2">{items.map((x) => <Flow key={x.id} from={x.sender.name} to={x.receiver.name} amount={x.amount} at={x.timestamp} onClick={() => openTxn(x.id)} />)}</div> : <p className="text-muted">{none}</p>;
  return (
    <Inspector open={!!txn} onClose={closeTxn}
      title={t ? <><div className="mono text-muted">{t.id}</div><div className="num text-[24px] font-semibold leading-tight tracking-tight">{money(t.amount)}</div></> : <div className="mono text-muted">{txn}</div>}
      footer={t && <><button className="btn btn-primary btn-sm" onClick={() => investigate({ title: `Transfer ${t.id}`, accounts: [t.sender.id, t.receiver.id], transactions: [t.id] })}>Add to investigation</button><Link className="btn btn-plain btn-sm" to={`/trails?origin=${t.sender.id}`}>Trace from sender</Link></>}>
      {error ? <Failure error={error} retry={reload} /> : !t ? <Rows /> : <>
        <div className="mb-4 flex gap-4"><Side title="Sender" a={t.sender_detail} /><Side title="Receiver" a={t.receiver_detail} /></div>
        <Facts items={[["Time", fullStamp(t.timestamp)], ["Type", t.type], ["Status", <Status key="s" value={t.status} />], ["Narration", t.narration || "None"], ["Source", t.synthetic ? "Synthetic ledger" : "Imported ledger"]]} />
        <Block title="Transaction risk">
          <div className="mb-2"><Score value={t.score} band={t.band} label /></div>
          {t.risk_parts.map((p) => <div key={p.label} className="mb-2"><div className="flex justify-between"><span>{p.label}</span><span className="num text-muted">{p.points} of {p.cap}</span></div>
            <div className="my-1 h-[3px] rounded-full bg-sunken"><div className="h-full rounded-full bg-accent" style={{ width: `${(p.points / p.cap) * 100}%` }} /></div><p className="text-[12.5px] text-muted">{p.detail}</p></div>)}
        </Block>
        {!!t.indicators.length && <Block title="Patterns this transfer supports">{t.indicators.map((x, i) => <div key={i} className="mb-2.5"><div>{x.title} <span className="text-muted">on {x.account.name}</span></div><p className="text-[12.5px] text-muted">{x.detail}</p></div>)}</Block>}
        <Block title="What the sender received before">{list(t.previous, "No receipts in the previous 72 hours.")}</Block>
        <Block title="What the receiver sent next">{list(t.subsequent, "No payments in the following 72 hours.")}</Block>
        <Block title="Other transfers between these accounts">{list(t.related, "This is the only transfer between them.")}</Block>
      </>}
    </Inspector>
  );
}

function InvestigateDialog({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [title, setTitle] = useState(draft?.title ?? "");
  const [description, setDescription] = useState(draft?.description ?? "");
  const [priority, setPriority] = useState("Medium");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: cases } = useApi<InvestigationSummary[]>(draft ? "/investigations" : null);
  const open = cases?.filter((c) => !["Closed", "Resolved"].includes(c.status)) ?? [];
  const toast = useToast(), go = useNavigate();
  const accounts = draft?.accounts ?? [], transactions = draft?.transactions ?? [];
  const save = async () => {
    setBusy(true);
    try {
      if (mode === "new") {
        const inv = await send<Investigation>("POST", "/investigations", { title, description, priority, accounts, transactions });
        invalidate(); onClose(); toast(`${inv.id} opened`); go(`/investigations/${inv.id}`);
      } else {
        const r = await send<{ added: number }>("POST", `/investigations/${target}/attachments`, { accounts, transactions });
        invalidate(); onClose(); toast(r.added ? `${plural(r.added, "item")} added to ${target}` : `Everything was already in ${target}`);
      }
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!draft} onClose={onClose} title={accounts.length || transactions.length ? "Add to investigation" : "New investigation"}
      footer={<><button className="btn btn-quiet" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || (mode === "new" ? title.trim().length < 3 : !target)} onClick={save}>{mode === "new" ? "Open investigation" : "Add to case"}</button></>}>
      {(!!accounts.length || !!transactions.length) && <p className="mb-3 text-muted">Attaching {[accounts.length && plural(accounts.length, "account"), transactions.length && plural(transactions.length, "transaction")].filter(Boolean).join(" and ")}.</p>}
      {(!!accounts.length || !!transactions.length) && !!open.length && <div className="mb-4"><Segmented label="Destination" value={mode} onChange={setMode} options={[["new", "New investigation"], ["existing", "Existing case"]]} /></div>}
      {mode === "new" ? <div className="space-y-3">
        <label className="block"><span className="mb-1 block text-[12.5px] text-muted">Title</span><input className="field" autoFocus maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-[12.5px] text-muted">Description</span><textarea className="field" rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What prompted this, and what needs to be established?" /></label>
        <label className="block"><span className="mb-1 block text-[12.5px] text-muted">Priority</span><select className="field" value={priority} onChange={(e) => setPriority(e.target.value)}>{["Low", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}</select></label>
      </div> : <label className="block"><span className="mb-1 block text-[12.5px] text-muted">Open case</span><select className="field" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose a case</option>{open.map((c) => <option key={c.id} value={c.id}>{c.id}: {c.title}</option>)}</select></label>}
    </Modal>
  );
}

export function Workbench({ children }: { children: ReactNode }) {
  const [txn, setTxn] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [n, setN] = useState(0);
  const closeTxn = useCallback(() => setTxn(null), []);
  const investigate = useCallback((d: Draft) => { setN((x) => x + 1); setDraft(d); }, []);
  return <Ctx.Provider value={{ txn, openTxn: setTxn, closeTxn, investigate }}>{children}<TxnInspector /><InvestigateDialog key={n} draft={draft} onClose={() => setDraft(null)} /></Ctx.Provider>;
}
