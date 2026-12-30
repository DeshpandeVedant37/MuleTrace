import { useEffect, useState } from "react";
import { AccountPicker } from "../components/AccountPicker";
import { Failure, Modal, PageHead, Rows, Score, SectionTitle, Segmented, Status, useToast } from "../components/ui";
import { invalidate, send, useApi } from "../lib/api";
import { money, plural } from "../lib/format";
import { useSession } from "../lib/session";
import type { Party } from "../lib/types";

interface Param { key: string; value: number; default: number; min: number; max: number; title: string; description: string }
interface Data { detection: Param[]; signals: { id: string; category: string; category_label: string; title: string; weight: number }[]; caps: Record<string, number>; bands: { name: string; floor: number }[]; dataset: { name: string; currency: string; notes: string[]; synthetic: boolean }; counts: Record<string, number>; analysis_ms: number }
interface Validation { available: boolean; threshold: number; precision: number | null; recall: number | null; table: { label: string; flagged: number; not_flagged: number }[]; scenarios: { name: string; label: string; accounts: number; flagged: number; mean_score: number }[]; note: string }
const TABS = [["workspace", "Workspace"], ["detection", "Detection"], ["data", "Data"], ["validation", "Validation"]] as const;
const SOURCES: Record<string, [string, string, string, string]> = {
  csv: ["MuleTrace CSV", "Columns: sender_id, receiver_id, amount, timestamp and optionally type.", "Ledger file", ""],
  paysim: ["PaySim", "Simulated mobile-money transfers. Loads a connected sample with labelled fraud kept.", "PaySim CSV", ""],
  ieee_cis: ["IEEE-CIS Fraud Detection", "Card payments. Payers are surrogate card profiles and trails stop after one hop, because the source has no accounts.", "train_transaction.csv", "train_identity.csv (optional)"],
  elliptic: ["Elliptic", "Bitcoin transaction graph. Analysed for structure only and never mixed into the ledger.", "elliptic_txs_edgelist.csv", "elliptic_txs_classes.csv (optional)"],
};

export default function Settings() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("workspace");
  const { data, error, reload } = useApi<Data>("/settings");
  return (<><PageHead title="Settings" /><div className="mb-7 max-w-[460px]"><Segmented label="Settings section" value={tab} onChange={setTab} options={TABS.map(([a, b]) => [a, b])} /></div>
    {error ? <Failure error={error} retry={reload} /> : !data ? <Rows /> : tab === "workspace" ? <WorkspaceTab data={data} /> : tab === "detection" ? <Detection data={data} /> : tab === "data" ? <DataTab data={data} /> : <ValidationTab />}</>);
}

function WorkspaceTab({ data }: { data: Data }) {
  const { theme, setTheme, user } = useSession();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const reset = async () => { setBusy(true); try { const r = await send<{ accounts: number; transactions: number }>("POST", "/demo/reset"); Object.keys(localStorage).filter((k) => k.startsWith("mt-note-")).forEach((k) => localStorage.removeItem(k)); invalidate(); setAsk(false); toast(`Demo data restored: ${r.accounts} parties and ${r.transactions} transactions`); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); } };
  return <div className="max-w-[680px] divide-y divide-line border-y border-line">
    <Row title="Theme" text="Saved in this browser."><div className="w-[170px]"><Segmented label="Theme" value={theme} onChange={setTheme} options={[["light", "Light"], ["dark", "Dark"]]} /></div></Row>
    <Row title="Signed in as" text={user!.role}><span className="text-right">{user!.name}<br /><span className="mono text-muted">{user!.email}</span></span></Row>
    <Row title="Ledger" text={`${plural(data.counts.accounts, "party", "parties")}, ${plural(data.counts.transactions, "transaction")}, analysed in ${data.analysis_ms} ms`}><span>{data.dataset.name}</span></Row>
    <Row title="Reset demo data" text="Restores the synthetic ledger and default thresholds. Investigations, notes, reports and alert decisions are deleted."><button className="btn btn-plain" onClick={() => setAsk(true)}>Reset demo data</button></Row>
    <Modal open={ask} onClose={() => setAsk(false)} title="Reset demo data?" footer={<><button className="btn btn-quiet" onClick={() => setAsk(false)}>Keep current data</button><button className="btn btn-danger" disabled={busy} onClick={reset}>{busy ? "Resetting…" : "Reset demo data"}</button></>}><p>Every investigation, note, report and alert decision will be deleted. This cannot be undone.</p></Modal>
  </div>;
}
const Row = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-4 py-4"><div className="max-w-[42ch]"><div className="font-medium">{title}</div><p className="text-[12.5px] text-muted">{text}</p></div>{children}</div>;

function Detection({ data }: { data: Data }) {
  const [values, setValues] = useState<Record<string, number>>({});
  useEffect(() => setValues(Object.fromEntries(data.detection.map((d) => [d.key, d.value]))), [data]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const dirty = data.detection.some((d) => values[d.key] !== d.value), custom = data.detection.some((d) => values[d.key] !== d.default);
  const save = async () => { setBusy(true); try { await send("PUT", "/settings/detection", values); invalidate(); toast("Thresholds applied and every score recalculated"); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); } };
  return <div className="grid gap-x-14 gap-y-9 lg:grid-cols-2">
    <section><SectionTitle>Thresholds</SectionTitle><div className="divide-y divide-line border-y border-line">{data.detection.map((d) => { const v = values[d.key] ?? d.value; return <label key={d.key} className="block py-3"><span className="flex justify-between font-medium">{d.title}<span className="num">{v}</span></span><span className="mb-2 block text-[12.5px] text-muted">{d.description}</span><input type="range" className="scrub" min={d.min} max={d.max} value={v} style={{ "--p": `${((v - d.min) / (d.max - d.min)) * 100}%` } as React.CSSProperties} onChange={(e) => setValues({ ...values, [d.key]: +e.target.value })} /></label>; })}</div>
      <div className="mt-4 flex gap-2"><button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? "Recalculating…" : "Apply and recalculate"}</button><button className="btn btn-quiet" disabled={!custom} onClick={() => setValues(Object.fromEntries(data.detection.map((d) => [d.key, d.default])))}>Use defaults</button></div></section>
    <section><SectionTitle>How a score is built</SectionTitle><p className="mb-3 text-soft">Each signal adds its weight multiplied by a strength between 0 and 1. Categories are capped, then added. The result is a priority from 0 to 100, not a probability.</p>
      <table className="data"><thead><tr><th className="!pl-0">Signal</th><th>Method</th><th style={{ textAlign: "right" }}>Weight</th></tr></thead><tbody>{data.signals.map((s) => <tr key={s.id}><td className="!pl-0">{s.title}</td><td className="text-muted">{s.category_label}</td><td className="num text-right">{s.weight}</td></tr>)}</tbody></table>
      <p className="mt-3 text-[12.5px] text-muted">Caps: rules {data.caps.rule}, statistics {data.caps.statistical}, graph {data.caps.graph}. Bands: {data.bands.slice().reverse().map((b) => `${b.name} from ${b.floor}`).join(", ")}.</p></section></div>;
}

function DataTab({ data }: { data: Data }) {
  const [source, setSource] = useState("csv");
  const [file, setFile] = useState<File | null>(null), [second, setSecond] = useState<File | null>(null);
  const [rows, setRows] = useState(1500);
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [from, setFrom] = useState<Party | null>(null), [to, setTo] = useState<Party | null>(null), [amount, setAmount] = useState(""), [type, setType] = useState("IMPS");
  const [effect, setEffect] = useState<{ text: string; rows: [string, number, number][] } | null>(null);
  const toast = useToast();
  const s = SOURCES[source];
  const load = async () => {
    setAsk(false); setBusy(true); setResult(null);
    const f = new FormData(); f.set("source", source); f.set("max_rows", String(rows)); f.set("file", file!); if (second && s[3]) f.set("secondary", second);
    try { const r = await send<{ mode: string; name?: string; transactions?: number; result?: Record<string, unknown> }>("POST", "/datasets/import", f); if (r.mode === "structural") { setResult(r.result!); toast("Structural analysis finished. The ledger was not changed."); } else { invalidate(); toast(`${r.name} loaded with ${plural(r.transactions!, "transaction")}`); } } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await send<{ sender: { before: number; after: number }; receiver: { before: number; after: number }; transaction: { id: string } }>("POST", "/transactions", { sender_id: from!.id, receiver_id: to!.id, amount: +amount, type }); invalidate(); setEffect({ text: `${r.transaction.id} added: ${money(+amount)} from ${from!.name} to ${to!.name}. Every score and graph was recalculated.`, rows: [[from!.name, r.sender.before, r.sender.after], [to!.name, r.receiver.before, r.receiver.after]] }); setAmount(""); } catch (x) { toast((x as Error).message, "error"); } finally { setBusy(false); }
  };
  return <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
    <section><SectionTitle>Load a dataset</SectionTitle><p className="mb-4 text-soft">Now using {data.dataset.name}. Sources are loaded one at a time and never combined.</p>{data.dataset.notes.map((n) => <p key={n} className="mb-1.5 border-l-2 border-line pl-3 text-[12.5px] text-muted">{n}</p>)}
      <div className="mt-5 space-y-3"><label className="block"><span className="mb-1 block text-[12.5px] text-muted">Source</span><select className="field" value={source} onChange={(e) => { setSource(e.target.value); setFile(null); setSecond(null); setResult(null); }}>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></label><p className="text-[12.5px] text-muted">{s[1]}</p>
        <label className="block"><span className="mb-1 block text-[12.5px] text-muted">{s[2]}</span><input key={source} type="file" accept=".csv,text/csv" className="field !h-auto py-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        {s[3] && <label className="block"><span className="mb-1 block text-[12.5px] text-muted">{s[3]}</span><input key={source + 2} type="file" accept=".csv,text/csv" className="field !h-auto py-1.5" onChange={(e) => setSecond(e.target.files?.[0] ?? null)} /></label>}
        {source !== "elliptic" && <label className="block"><span className="mb-1 block text-[12.5px] text-muted">Transactions to keep, up to 5,000</span><input type="number" className="field" min={50} max={5000} value={rows} onChange={(e) => setRows(+e.target.value)} /></label>}
        <button className="btn btn-primary" disabled={!file || busy} onClick={() => (source === "elliptic" ? load() : setAsk(true))}>{busy ? "Working…" : source === "elliptic" ? "Analyse structure" : "Load dataset"}</button></div>
      {result && <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-line pt-4">{Object.entries(result).filter(([, v]) => typeof v === "number").map(([k, v]) => <div key={k}><dt className="text-[12.5px] text-muted">{k.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())}</dt><dd className="num font-medium">{(v as number) < 1 && (v as number) > 0 ? (v as number).toPrecision(3) : (v as number).toLocaleString("en-IN")}</dd></div>)}</dl>}</section>
    <section><SectionTitle>Add a transaction</SectionTitle><p className="mb-4 text-soft">Posts one settled transfer dated now, then recalculates the graph, scores and alerts.</p>
      <form className="space-y-3" onSubmit={add}><AccountPicker label="Sender" value={from} onChange={setFrom} /><AccountPicker label="Receiver" value={to} onChange={setTo} /><div className="grid grid-cols-2 gap-3"><label><span className="mb-1 block text-[12px] text-muted">Amount</span><input required type="number" min={1} step="0.01" className="field" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><label><span className="mb-1 block text-[12px] text-muted">Type</span><select className="field" value={type} onChange={(e) => setType(e.target.value)}>{["IMPS", "UPI", "NEFT", "RTGS"].map((t) => <option key={t}>{t}</option>)}</select></label></div><button className="btn btn-primary" disabled={busy || !from || !to || !(+amount > 0)}>Add and recalculate</button></form>
      {effect && <div className="mt-5 border-t border-line pt-4" role="status"><p className="mb-2">{effect.text}</p>{effect.rows.map(([n, a, b]) => <p key={n} className="num text-soft">{n}: risk {a.toFixed(1)} before, {b.toFixed(1)} after</p>)}</div>}</section>
    <Modal open={ask} onClose={() => setAsk(false)} title="Replace the current ledger?" footer={<><button className="btn btn-quiet" onClick={() => setAsk(false)}>Cancel</button><button className="btn btn-danger" onClick={load}>Replace ledger</button></>}><p>Loading {s[0]} removes the current ledger along with its investigations, notes, reports and alert decisions. You can return to the demo data from Workspace.</p></Modal></div>;
}

function ValidationTab() {
  const { data: v, error, reload } = useApi<Validation>("/validation");
  if (error) return <Failure error={error} retry={reload} />;
  if (!v) return <Rows />;
  if (!v.available) return <p className="text-muted">This dataset has no labels, so detection cannot be checked against it.</p>;
  const pct = (x: number | null) => (x === null ? "Not defined" : `${Math.round(x * 100)}%`);
  return <div className="max-w-[860px]"><p className="mb-5 max-w-[70ch] text-soft">{v.note}</p><p className="mb-6">An account counts as flagged when it scores {v.threshold} or more, or belongs to a high-risk network. On that basis precision is <b className="num font-semibold">{pct(v.precision)}</b> and recall is <b className="num font-semibold">{pct(v.recall)}</b>.</p>
    <div className="sheet mb-8 overflow-hidden"><table className="data"><thead><tr><th>Label in the data</th><th style={{ textAlign: "right" }}>Flagged</th><th style={{ textAlign: "right" }}>Not flagged</th></tr></thead><tbody>{v.table.map((r) => <tr key={r.label}><td className="capitalize">{r.label}</td><td className="num text-right">{r.flagged}</td><td className="num text-right">{r.not_flagged}</td></tr>)}</tbody></table></div>
    <SectionTitle>By scenario</SectionTitle><div className="sheet overflow-hidden"><table className="data"><thead><tr><th>Scenario</th><th>Label</th><th style={{ textAlign: "right" }}>Flagged</th><th>Mean score</th></tr></thead><tbody>{v.scenarios.map((s) => <tr key={s.name}><td>{s.name}</td><td><Status value={s.label === "ambiguous" ? "Ambiguous" : "Suspicious"} /></td><td className="num text-right">{s.flagged} of {s.accounts}</td><td><Score value={s.mean_score} band={s.mean_score >= 75 ? "Critical" : s.mean_score >= 50 ? "High" : s.mean_score >= 25 ? "Elevated" : "Low"} /></td></tr>)}</tbody></table></div></div>;
}
