import { X } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { query, useApi } from "../lib/api";
import type { AccountRow, Party } from "../lib/types";
import { Score } from "./ui";

/** Search-as-you-type account selector. `suggested` appears before anything is typed. */
export function AccountPicker({ label, value, onChange, suggested }: { label: string; value: Party | null; onChange: (p: Party | null) => void; suggested?: (Party & { reason?: string })[] }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 140); return () => clearTimeout(t); }, [q]);
  const { data } = useApi<{ items: AccountRow[] }>(open && (term || !suggested) ? `/accounts${query({ q: term, size: 8 })}` : null);
  const items: (Party & { reason?: string })[] = q.trim() !== term ? [] : term || !suggested ? data?.items ?? [] : suggested; // never offer results for an older query
  const pick = (p: Party) => { onChange(p); setOpen(false); setQ(""); };
  let hint: ReactNode = null;
  if (open && !items.length && term && data) hint = <p className="px-2 py-2 text-muted">No account matches.</p>;
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <label htmlFor={id} className="mb-1 block text-[12px] text-muted">{label}</label>
      <div className="relative">
        <input id={id} className="field pr-8" role="combobox" aria-expanded={open} aria-controls={`${id}-l`} autoComplete="off" placeholder="Name or account number" value={open ? q : value ? `${value.name}` : ""}
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={(e) => { if (e.key === "Enter" && items[0]) { pick(items[0]); e.currentTarget.blur(); } if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }} />
        {value && !open && <button className="absolute right-1.5 top-1.5 grid size-[22px] place-items-center rounded text-muted hover:text-ink" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}><X size={13} /></button>}
      </div>
      {open && (!!items.length || hint) && <div id={`${id}-l`} role="listbox" className="absolute left-0 top-full z-50 mt-1.5 max-h-[320px] w-full min-w-[270px] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-glass)]">
        {hint}{items.map((p) => <button key={p.id} role="option" aria-selected={p.id === value?.id} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-sunken"><span className="min-w-0"><span className="block truncate">{p.name}</span><span className={p.reason ? "block truncate text-[12px] text-muted" : "mono text-muted"}>{p.reason ?? p.id}</span></span><Score value={p.score} band={p.band} /></button>)}
      </div>}
    </div>
  );
}
