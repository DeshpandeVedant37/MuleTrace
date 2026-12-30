import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { send } from "../lib/api";
import { useSession } from "../lib/session";
import { Mark } from "../components/Shell";

const PATHS = ["M-20 300 C160 300 150 150 330 150 S520 300 700 300 S880 210 1100 210", "M-20 300 C160 300 150 300 330 300 S520 300 700 300 S880 210 1100 210", "M-20 300 C160 300 150 450 330 450 S520 300 700 300 S880 390 1100 390", "M-20 120 C120 120 170 150 330 150", "M-20 490 C120 490 170 450 330 450"];
const DOTS: [number, number, number][] = [[330, 150, 8], [330, 300, 8], [330, 450, 8], [700, 300, 13]];

export default function Login() {
  const { signIn } = useSession();
  const [email, setEmail] = useState("analyst@muletrace.demo");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    send<{ email: string; password: string }>("GET", "/auth/demo").then((d) => {
      if (!d.password) return;
      setEmail(d.email); setPassword((typed) => typed || d.password); setFilled(true);
    }).catch(() => {}); // the form still works by hand
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await signIn(email, password); } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  return (
    <main className="relative grid min-h-dvh items-center overflow-hidden px-5 md:px-[7vw]">
      <div className="ambient" />
      <svg viewBox="0 0 1080 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 -z-0 h-full w-full" aria-hidden>
        {PATHS.map((d, i) => <motion.path key={i} d={d} fill="none" stroke={i === 0 || i === 2 ? "var(--accent)" : "var(--low)"} strokeOpacity={i === 0 || i === 2 ? 0.5 : 0.45} strokeWidth={[26, 15, 20, 9, 9][i]} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.7, delay: i > 2 ? 0 : 0.25, ease: [0.3, 0, 0.1, 1] }} />)}
        {DOTS.map(([x, y, r]) => <circle key={`${x}${y}`} cx={x} cy={y} r={r} fill="var(--surface)" stroke="var(--ink)" strokeWidth="2.5" />)}
      </svg>
      <motion.form onSubmit={submit} className="glass z-10 w-full max-w-[392px] justify-self-center p-7 md:justify-self-end" style={{ background: "var(--surface)" }} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
        <div className="mb-6 flex items-center gap-3"><Mark size={34} /><div className="leading-tight"><div className="text-[18px] font-semibold tracking-[-0.02em]">MuleTrace India</div><div className="text-[12.5px] text-muted">Financial network investigation</div></div></div>
        <label className="mb-3 block"><span className="mb-1 block text-[12.5px] text-soft">Email</span><input className="field !h-[40px]" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="mb-4 block"><span className="mb-1 block text-[12.5px] text-soft">Password</span><input className="field !h-[40px]" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p role="alert" className="mb-3 text-critical-ink">{error}</p>}
        <button className="btn btn-primary !h-[40px] w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="mt-4 text-[12.5px] text-muted">{filled && "The demo analyst account is filled in for you. "}All data in this workspace is synthetic.</p>
      </motion.form>
    </main>
  );
}
