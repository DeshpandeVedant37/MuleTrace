import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { money, stamp } from "../lib/format";
import type { Band, Party } from "../lib/types";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const bandVar: Record<Band, string> = { Low: "var(--low)", Elevated: "var(--elevated)", High: "var(--high)", Critical: "var(--critical)" };

/** Score as number + quarter ticks: the filled ticks restate the band without relying on colour. */
export function Score({ value, band, label = false, size = "md" }: { value: number; band: Band; label?: boolean; size?: "md" | "lg" }) {
  const level = ["Low", "Elevated", "High", "Critical"].indexOf(band);
  return (
    <span className="relative inline-flex items-center gap-2 whitespace-nowrap" title={`${band}: ${value} of 100`}>
      <span className={cx("num font-medium", size === "lg" ? "text-[28px] font-semibold leading-none tracking-tight" : "min-w-[1.35em] text-right")}>{Math.round(value)}</span>
      <span className="flex items-end gap-[2px]" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} className="block w-[3px] rounded-[1px]" style={{ height: (size === "lg" ? 9 : 5) + i * (size === "lg" ? 4 : 2), background: i <= level ? bandVar[band] : "var(--line)" }} />
        ))}
      </span>
      {label ? <span className="text-[12px] text-soft">{band}</span> : <span className="sr-only">{band}</span>}
    </span>
  );
}

const statusTone: Record<string, string> = {
  New: "var(--accent)", "Under Review": "var(--elevated)", Escalated: "var(--critical)", Resolved: "var(--low)", Closed: "var(--low)", Reviewed: "var(--low)", Dismissed: "var(--low)",
  Converted: "var(--accent)", Settled: "var(--low)", Pending: "var(--elevated)", Reversed: "var(--critical)", Medium: "var(--elevated)", High: "var(--high)", Critical: "var(--critical)", Low: "var(--low)",
};
export const Status = ({ value }: { value: string }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-soft">
    <i className="size-[7px] rounded-full" style={{ background: statusTone[value] ?? "var(--low)" }} />{value}
  </span>
);

export const PartyCell = ({ p, link = true }: { p: Party; link?: boolean }) => (
  <span className="block min-w-0 leading-tight">
    {link ? <Link to={`/accounts/${p.id}`} onClick={(e) => e.stopPropagation()} className="block truncate hover:underline underline-offset-3">{p.name}</Link> : <span className="block truncate">{p.name}</span>}
    <span className="mono whitespace-nowrap text-muted">{p.id}</span>
  </span>
);

export function PageHead({ title, children, note }: { title: ReactNode; children?: ReactNode; note?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
      <div className="max-w-[68ch]">
        <h1 className="text-[25px] font-semibold leading-tight tracking-[-0.022em]">{title}</h1>
        {note && <p className="mt-1 text-muted">{note}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export const SectionTitle = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="mb-2.5 flex items-baseline justify-between gap-4"><h2 className="text-[15px] font-semibold tracking-[-0.01em]">{children}</h2>{aside && <div className="text-[12.5px] text-muted">{aside}</div>}</div>
);

export const Skeleton = ({ className }: { className?: string }) => <div className={cx("skeleton", className)} aria-hidden />;
export const Rows = ({ n = 8 }: { n?: number }) => <div className="space-y-3 p-4" role="status" aria-label="Loading">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-5" />)}</div>;

export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center px-6 py-12 text-center">
    <svg width="76" height="34" viewBox="0 0 76 34" fill="none" stroke="var(--low)" strokeWidth="1.4" aria-hidden className="mb-4"><path d="M8 17h9c12 0 9-11 21-11s9 11 21 11h9M17 17c12 0 9 11 21 11s9-11 21-11" strokeDasharray="3 4" /><circle cx="6" cy="17" r="4" fill="var(--surface)" /><circle cx="70" cy="17" r="4" fill="var(--surface)" /></svg>
    <p className="font-medium">{title}</p>
    {children && <p className="mt-1 max-w-[46ch] text-muted">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
export const Failure = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <div role="alert" className="flex flex-col items-center px-6 py-12 text-center">
    <AlertTriangle size={20} className="mb-3 text-critical" /><p className="font-medium">This could not be loaded</p><p className="mt-1 max-w-[52ch] text-muted">{error.message}</p>
    {retry && <button className="btn btn-plain mt-4" onClick={retry}>Try again</button>}
  </div>
);

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-[9px] p-[3px]" style={{ background: "color-mix(in srgb, var(--ink) 7%, transparent)" }}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
          className={cx("relative flex-1 whitespace-nowrap rounded-[7px] px-2.5 py-1 text-[12.5px] transition-colors", v === value ? "font-medium text-ink" : "text-muted hover:text-ink")}
          style={v === value ? { background: "var(--raised)", boxShadow: "0 1px 3px rgb(0 0 0 / .12)" } : undefined}>{text}</button>
      ))}
    </div>
  );
}

export const Switch = ({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-3 py-[3px] text-left text-[12.5px]">
    <span className={cx("flex min-w-0 items-center gap-2", !on && "text-muted")}>{children}</span>
    <span className="relative h-[16px] w-[27px] shrink-0 rounded-full transition-colors" style={{ background: on ? "var(--accent)" : "color-mix(in srgb, var(--ink) 18%, transparent)" }}>
      <i className="absolute top-[2px] size-[12px] rounded-full bg-white shadow-sm transition-[left]" style={{ left: on ? 13 : 2 }} />
    </span>
  </button>
);

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[12.5px] text-muted">
      <span className="num">{total ? `${(page - 1) * size + 1} to ${Math.min(page * size, total)} of ${total.toLocaleString("en-IN")}` : "No results"}</span>
      <span className="flex items-center gap-1">
        <button className="icon-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={16} /></button>
        <span className="num px-1">Page {page} of {pages}</span>
        <button className="icon-btn" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={16} /></button>
      </span>
    </div>
  );
}

export function SortHead({ id, children, sort, order, onSort, right }: { id: string; children: ReactNode; sort: string; order: string; onSort: (id: string) => void; right?: boolean }) {
  const on = sort === id;
  return (
    <th aria-sort={on ? (order === "asc" ? "ascending" : "descending") : "none"} style={right ? { textAlign: "right" } : undefined}>
      <button onClick={() => onSort(id)} className={cx("inline-flex items-center gap-1 hover:text-ink", on && "text-ink")}>
        {children}{on && (order === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  );
}

/** Traps focus loosely: focuses on open, restores on close, Escape closes. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => { if (!ref.current?.contains(document.activeElement)) (ref.current?.querySelector<HTMLElement>("[autofocus],input,textarea,button") ?? ref.current)?.focus(); }, 30);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); }
      if (e.key === "Tab" && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input,select,textarea")];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => { clearTimeout(t); document.removeEventListener("keydown", key, true); before?.focus?.(); };
  }, [open]);
  return ref;
}

export function Modal({ open, onClose, title, children, footer, width = 500 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useDialog(open, onClose);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-[rgb(20_23_21/0.28)] p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="glass glass-dense w-full outline-none" style={{ maxWidth: width }}
            initial={{ y: 14, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 8, scale: 0.985 }} transition={{ type: "spring", stiffness: 420, damping: 34 }}>
            <div className="flex items-center justify-between px-5 pt-4"><h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2><button className="icon-btn -mr-2" aria-label="Close" onClick={onClose}><X size={17} /></button></div>
            <div className="px-5 pb-5 pt-2">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-[var(--glass-rim)] px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, document.body);
}

/** Floating glass inspector anchored to the right edge. Non-modal, so the data behind it stays usable. */
export function Inspector({ open, onClose, title, children, footer, top = 76 }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; top?: number }) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.aside aria-label="Inspector" className="glass glass-dense fixed bottom-3 right-3 z-40 flex w-[min(388px,calc(100vw-24px))] flex-col overflow-hidden" style={{ top, position: "fixed" }}
          initial={{ opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 26 }} transition={{ type: "spring", stiffness: 380, damping: 36 }}>
          <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-3.5"><div className="min-w-0 flex-1">{title}</div><button className="icon-btn -mr-1.5 -mt-1" aria-label="Close inspector" onClick={onClose}><X size={16} /></button></div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div className="flex flex-wrap gap-2 border-t border-[var(--glass-rim)] px-4 py-3">{footer}</div>}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
    {items.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[12px] text-muted">{k}</dt><dd className="num break-words">{v}</dd></div>)}
  </dl>
);

export const Flow = ({ from, to, amount, at, onClick, extra, active }: { from: string; to: string; amount: number; at: string; onClick?: () => void; extra?: ReactNode; active?: boolean }) => (
  <button type="button" onClick={onClick} className={cx("block w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)]", active && "bg-accent-wash")}>
    <span className="flex justify-between gap-3"><span className="min-w-0 truncate">{from} <span className="text-muted">to</span> {to}</span><span className="num shrink-0 font-medium">{money(amount)}</span></span>
    <span className="mono flex justify-between text-muted"><span>{stamp(at)}</span>{extra}</span>
  </button>
);

/* ---- toasts */
const ToastCtx = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, set] = useState<{ id: number; text: string; tone: string }[]>([]);
  const next = useRef(0);
  const push = useCallback((text: string, tone = "ok") => {
    const id = ++next.current;
    set((x) => [...x.slice(-2), { id, text, tone }]);
    setTimeout(() => set((x) => x.filter((t) => t.id !== id)), tone === "error" ? 7000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>{children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-5 left-1/2 z-[90] flex -translate-x-1/2 flex-col items-center gap-2">
        <AnimatePresence>{items.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="glass glass-dense flex items-center gap-2.5 !rounded-xl px-4 py-2.5 text-[13px]">
            <i className="size-2 rounded-full" style={{ background: t.tone === "error" ? "var(--critical)" : "var(--accent)" }} />{t.text}
          </motion.div>))}</AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

export const ChartTip = ({ title, rows }: { title: string; rows: [string, string, string?][] }) => (
  <div className="glass glass-dense !rounded-[10px] px-3 py-2 text-[12px]">
    <div className="mb-1 font-medium">{title}</div>
    {rows.map(([k, v, c]) => <div key={k} className="flex items-center gap-2"><i className="size-2 rounded-[2px]" style={{ background: c ?? "transparent" }} /><span className="text-muted">{k}</span><span className="num ml-auto pl-4">{v}</span></div>)}
  </div>
);
