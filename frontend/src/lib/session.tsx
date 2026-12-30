import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getToken, invalidate, send, setToken } from "./api";

interface User { email: string; name: string; role: string }
type Theme = "light" | "dark";
interface Session { user: User | null; ready: boolean; signIn: (email: string, password: string) => Promise<void>; signOut: () => void; theme: Theme; setTheme: (t: Theme) => void }
const Ctx = createContext<Session>(null!);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(!getToken());
  const [theme, apply] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) || "light");
  const clear = useCallback(() => { setToken(null); setUser(null); invalidate(); }, []);
  useEffect(() => {
    if (getToken()) send<User>("GET", "/auth/me").then(setUser).catch(() => {}).finally(() => setReady(true));
    window.addEventListener("mt-signed-out", clear);
    return () => window.removeEventListener("mt-signed-out", clear);
  }, [clear]);
  return (
    <Ctx.Provider value={{
      user, ready, theme,
      signIn: async (email, password) => { const r = await send<{ token: string; user: User }>("POST", "/auth/login", { email, password }); setToken(r.token); setUser(r.user); },
      signOut: () => { send("POST", "/auth/logout").catch(() => {}).finally(clear); },
      setTheme: (t) => { document.documentElement.dataset.theme = t; localStorage.setItem("mt-theme", t); apply(t); },
    }}>{children}</Ctx.Provider>
  );
}
