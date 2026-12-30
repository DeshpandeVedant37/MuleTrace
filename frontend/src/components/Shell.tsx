import { AnimatePresence, motion } from "framer-motion";
import { Bell, BriefcaseBusiness, ChevronRight, CircleUserRound, FileText, Gauge, LogOut, Menu, Moon, PanelLeft, ReceiptText, Search, Settings2, Sun, TriangleAlert, UserSearch, Waypoints, Workflow } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { invalidate, query, send, useApi } from "../lib/api";
import { money, setCurrency, stamp } from "../lib/format";
import { useSession } from "../lib/session";
import type { Alert, Network, Overview, Party, Txn } from "../lib/types";
import { cx, Score } from "./ui";
import { useWorkbench } from "./Workbench";

const NAV: [string, [string, string, typeof Gauge][]][] = [
  ["Command centre", [["/", "Overview", Gauge], ["/alerts", "Alerts", TriangleAlert]]],
  ["Investigate", [["/network", "Network Explorer", Waypoints], ["/transactions", "Transaction Forensics", ReceiptText], ["/trails", "Money Trails", Workflow], ["/accounts", "Account Intelligence", UserSearch]]],
  ["Workspace", [["/investigations", "Investigations", BriefcaseBusiness], ["/reports", "Reports", FileText]]],
  ["System", [["/settings", "Settings", Settings2]]],
];

export const Mark = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="9" fill="var(--ink)" /><path d="M6 16h4c5 0 4-7 8-7s3 7 8 7M10 16c5 0 4 7 8 7s3-7 8-7" fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" /></svg>
);

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", out);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", key); };
  }, [open]);
  return { open, setOpen, ref };
}
const Pop = ({ open, children, width }: { open: boolean; children: ReactNode; width: number }) => (
  <AnimatePresence>{open && <motion.div className="glass glass-dense !absolute right-0 top-[calc(100%+10px)] z-50 overflow-hidden" style={{ width }} initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.14 }}>{children}</motion.div>}</AnimatePresence>
);

function Notifications() {
  const pop = usePopover();
  const { data } = useApi<{ unread: number; items: Alert[] }>("/notifications");
  const toggle = async () => {
    if (pop.open && data?.unread) { await send("POST", "/notifications/read"); invalidate(); }
    pop.setOpen(!pop.open);
  };
  return (
    <div ref={pop.ref} className="relative">
      <button className="icon-btn relative" onClick={toggle} aria-label={`Notifications, ${data?.unread ?? 0} unread`} aria-expanded={pop.open}>
        <Bell size={17} />{!!data?.unread && <span className="num absolute -right-0.5 -top-0.5 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-critical-ink px-1 text-[9.5px] font-semibold text-canvas">{data.unread}</span>}
      </button>
      <Pop open={pop.open} width={350}>
        <div className="flex items-baseline justify-between px-4 pb-1 pt-3"><b className="font-semibold">Unreviewed alerts</b>{!!data?.unread && <button className="link text-[12.5px]" onClick={async () => { await send("POST", "/notifications/read"); invalidate(); }}>Mark all read</button>}</div>
        <div className="max-h-[400px] overflow-y-auto p-2">
          {data?.items.map((a) => (
            <Link key={a.id} to={`/alerts?open=${a.id}`} onClick={() => pop.setOpen(false)} className="flex gap-2.5 rounded-lg px-2 py-2 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)]">
              <i className="mt-1.5 size-[7px] shrink-0 rounded-full" style={{ background: a.seen ? "transparent" : "var(--accent)" }} />
              <span className="min-w-0 flex-1"><span className="flex justify-between gap-2"><span className="truncate font-medium">{a.account.name}</span><Score value={a.risk_score} band={a.band} /></span><span className="block truncate text-[12.5px] text-muted">{a.detection_type}, {stamp(a.detected_at)}</span></span>
            </Link>))}
          {data && !data.items.length && <p className="px-2 py-6 text-center text-muted">Every alert has been reviewed.</p>}
        </div>
      </Pop>
    </div>
  );
}

interface Found { accounts: Party[]; transactions: Txn[]; identifiers: { id: string; kind: string; label: string; accounts: string[] }[]; networks: Network[]; investigations: { id: string; title: string; status: string }[]; alerts: Alert[] }

function CommandSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [at, setAt] = useState(0);
  const go = useNavigate();
  const { openTxn } = useWorkbench();
  useEffect(() => { const t = setTimeout(() => { setTerm(q.trim()); setAt(0); }, 130); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (open) { setQ(""); setTerm(""); } }, [open]);
  const { data, loading, error } = useApi<Found>(open && term ? `/search${query({ q: term })}` : null);
  const pick = (f: () => void) => () => { f(); onClose(); };
  const items: { group: string; key: string; main: ReactNode; side: ReactNode; run: () => void }[] = !data ? [] : [
    ...data.networks.map((n) => ({ group: "Networks", key: n.id, main: <>{n.label}</>, side: <span className="mono text-muted">{n.id}</span>, run: pick(() => go(`/network?scope=network:${n.id}`)) })),
    ...data.accounts.map((a) => ({ group: "Accounts", key: a.id, main: <>{a.name} <span className="mono ml-1.5 text-muted">{a.id}</span></>, side: a.kind === "bank_account" ? <Score value={a.score} band={a.band} /> : <span className="text-muted">{a.type}</span>, run: pick(() => go(`/accounts/${a.id}`)) })),
    ...data.identifiers.map((i) => ({ group: "Devices and phones", key: i.id, main: <span className="mono">{i.label}</span>, side: <span className="text-muted">{i.accounts.length} linked</span>, run: pick(() => go(`/network?scope=identifier:${i.id}`)) })),
    ...data.transactions.map((t) => ({ group: "Transactions", key: t.id, main: <span className="mono">{t.id}</span>, side: <span className="num">{money(t.amount)}</span>, run: pick(() => openTxn(t.id)) })),
    ...data.alerts.map((a) => ({ group: "Alerts", key: a.id, main: <><span className="mono">{a.id}</span> {a.account.name}</>, side: <span className="text-muted">{a.status}</span>, run: pick(() => go(`/alerts?open=${a.id}`)) })),
    ...data.investigations.map((i) => ({ group: "Investigations", key: i.id, main: <>{i.title}</>, side: <span className="mono text-muted">{i.id}</span>, run: pick(() => go(`/investigations/${i.id}`)) })),
  ];
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") items[at]?.run();
    else if (e.key === "Escape") onClose();
  };
  return (
    <AnimatePresence>{open && (
      <motion.div className="fixed inset-0 z-[80] bg-[rgb(20_23_21/0.2)] px-4 pt-[13vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.13 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <motion.div role="dialog" aria-modal="true" aria-label="Search" className="glass glass-dense mx-auto max-w-[600px] overflow-hidden" initial={{ y: -10, scale: 0.985 }} animate={{ y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 480, damping: 36 }}>
          <div className="flex items-center gap-3 px-4"><Search size={18} className="text-muted" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} aria-label="Search everything" placeholder="Account, name, device, phone, transaction or case" className="h-[54px] flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted" /></div>
          {term && <div className="max-h-[52vh] overflow-y-auto border-t border-[var(--glass-rim)] p-2">
            {items.map((x, i) => <div key={x.group + x.key}>
              {x.group !== items[i - 1]?.group && <div className="px-2.5 pb-1 pt-2.5 text-[12px] text-muted">{x.group}</div>}
              <button onClick={x.run} onMouseMove={() => setAt(i)} className="flex w-full items-center justify-between gap-4 rounded-lg px-2.5 py-2 text-left" style={i === at ? { background: "color-mix(in srgb, var(--ink) 8%, transparent)" } : undefined}><span className="min-w-0 truncate">{x.main}</span><span className="shrink-0">{x.side}</span></button>
            </div>)}
            {error && <p className="px-3 py-6 text-center text-muted">{error.message}</p>}
            {!loading && data && !items.length && <p className="px-3 py-6 text-center text-muted">Nothing in the ledger matches "{term}".</p>}
          </div>}
        </motion.div>
      </motion.div>)}
    </AnimatePresence>
  );
}

const TITLES = Object.fromEntries(NAV.flatMap(([group, items]) => items.map(([to, label]) => [to, [group, label]])));

export default function Shell() {
  const { user, signOut, theme, setTheme } = useSession();
  const { pathname } = useLocation();
  const canvas = pathname === "/network";
  const [wide, setWide] = useState(() => localStorage.getItem("mt-nav") !== "rail");
  const [peek, setPeek] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  const profile = usePopover();
  const { data: overview } = useApi<Overview>("/overview");
  if (overview) setCurrency(overview.dataset.currency);
  useEffect(() => { setDrawer(false); setPeek(false); if (!canvas) window.scrollTo(0, 0); }, [pathname, canvas]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) { e.preventDefault(); setSearch(true); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const full = canvas ? peek : wide; // the graph gets the room unless asked otherwise
  const toggle = () => { if (canvas) return setPeek(!peek); localStorage.setItem("mt-nav", wide ? "rail" : "wide"); setWide(!wide); };
  const root = "/" + pathname.split("/")[1], leaf = pathname.split("/")[2];
  const [group, label] = TITLES[root] ?? ["MuleTrace", "Not found"];

  const nav = (open: boolean) => (
    <nav aria-label="Main" className="flex h-full flex-col p-2.5">
      <Link to="/" className="mb-3 flex items-center gap-2.5 px-1.5 pt-1.5" aria-label="MuleTrace India home"><Mark />{open && <span className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.02em]">MuleTrace <span className="font-normal text-muted">India</span></span>}</Link>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {NAV.map(([title, items]) => (
          <div key={title} className="mb-3">
            {open ? <div className="px-2.5 pb-1 pt-1.5 text-[12px] text-muted">{title}</div> : <div className="mx-2 mb-2 border-t border-[var(--glass-rim)]" />}
            {items.map(([to, text, Icon]) => (
              <NavLink key={to} to={to} end={to === "/"} title={open ? undefined : text} aria-label={text} className={({ isActive }) => cx("relative mb-0.5 flex h-[34px] items-center gap-2.5 rounded-[10px] px-2.5 transition-colors", isActive ? "font-medium text-ink" : "text-soft hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)]")}>
                {({ isActive }) => <>
                  {isActive && <motion.span layoutId={drawer ? "nav-m" : "nav"} className="absolute inset-0 -z-10 rounded-[10px]" style={{ background: "var(--raised)", boxShadow: "0 1px 2px rgb(0 0 0 / .08), 0 0 0 1px var(--glass-rim)" }} transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                  <Icon size={17} strokeWidth={1.8} className={cx("shrink-0", isActive && "text-accent-ink")} />{open && <span className="whitespace-nowrap">{text}</span>}
                </>}
              </NavLink>))}
          </div>))}
      </div>
      {open && overview?.dataset.synthetic && <p className="px-2.5 pb-2 text-[12px] leading-snug text-muted">Synthetic demonstration data. No real people or accounts.</p>}
    </nav>
  );

  return (
    <>
      <div className="ambient" />
      <aside className={cx("glass !fixed bottom-3 left-3 top-3 z-50 hidden overflow-hidden transition-[width] duration-300 ease-out md:block", full ? "w-[226px]" : "w-[62px]")}>{nav(full)}</aside>
      <AnimatePresence>{drawer && <motion.div className="fixed inset-0 z-[60] bg-[rgb(20_23_21/0.3)] md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(e) => e.target === e.currentTarget && setDrawer(false)}>
        <motion.aside className="glass glass-dense !absolute bottom-3 left-3 top-3 w-[240px]" initial={{ x: -260 }} animate={{ x: 0 }} exit={{ x: -260 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}>{nav(true)}</motion.aside></motion.div>}</AnimatePresence>

      <div className={cx("transition-[padding] duration-300 ease-out", canvas ? "md:pl-[86px]" : full ? "md:pl-[250px]" : "md:pl-[86px]")}>
        <header className="glass !sticky top-3 z-30 mx-3 mt-3 flex h-[50px] items-center gap-1.5 !rounded-[15px] px-2 md:ml-0">
          <button className="icon-btn md:!hidden" aria-label="Open menu" onClick={() => setDrawer(true)}><Menu size={18} /></button>
          <button className="icon-btn max-md:!hidden" aria-label={full ? "Collapse sidebar" : "Expand sidebar"} onClick={toggle}><PanelLeft size={17} /></button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
            <span className="text-muted max-sm:hidden">{group}</span><ChevronRight size={13} className="text-muted max-sm:hidden" />
            {leaf ? <><Link to={root} className="whitespace-nowrap text-muted hover:text-ink">{label}</Link><ChevronRight size={13} className="text-muted" /><span className="mono truncate">{leaf}</span></> : <span className="whitespace-nowrap font-medium">{label}</span>}
          </nav>
          <button onClick={() => setSearch(true)} className="ml-auto flex h-[32px] items-center gap-2 rounded-[9px] px-2.5 text-muted transition-colors hover:text-ink sm:w-[250px]" style={{ background: "color-mix(in srgb, var(--ink) 5.5%, transparent)" }} aria-label="Search">
            <Search size={15} /><span className="max-sm:hidden">Search the ledger</span><kbd className="mono ml-auto max-sm:hidden">Ctrl K</kbd></button>
          <button className="icon-btn" aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</button>
          <Notifications />
          <div ref={profile.ref} className="relative">
            <button className="icon-btn" aria-label="Your profile" aria-expanded={profile.open} onClick={() => profile.setOpen(!profile.open)}><CircleUserRound size={18} /></button>
            <Pop open={profile.open} width={240}><div className="p-4 pb-3"><div className="font-medium">{user!.name}</div><div className="text-[12.5px] text-muted">{user!.role}</div><div className="mono mt-1 text-muted">{user!.email}</div></div>
              <div className="border-t border-[var(--glass-rim)] p-2"><button className="btn btn-quiet w-full !justify-start" onClick={signOut}><LogOut size={15} />Sign out</button></div></Pop>
          </div>
        </header>
        <main className={canvas ? "" : "mx-auto max-w-[1380px] px-4 pb-16 pt-7 md:pl-3 md:pr-6"}><Outlet /></main>
      </div>
      <CommandSearch open={search} onClose={() => setSearch(false)} />
    </>
  );
}
