import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const TOKEN = "mt-token";
export const getToken = () => localStorage.getItem(TOKEN);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN));

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Cannot reach the MuleTrace server. Check that the backend is running.", 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (res.status === 401 && path !== "/auth/login") window.dispatchEvent(new Event("mt-signed-out"));
    const fallback = res.status >= 500 ? "The MuleTrace server is not responding. Check that the backend is running." : `Request failed (${res.status}).`;
    throw new ApiError(typeof body?.detail === "string" ? body.detail : fallback, res.status);
  }
  return res;
}

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const res = await call(path, { method, body: form ? body : body === undefined ? undefined : JSON.stringify(body), headers: form || body === undefined ? {} : { "Content-Type": "application/json" } });
  return res.status === 204 ? (undefined as T) : res.json();
}

export async function download(path: string, filename: string, open = false) {
  const blob = await (await call(path)).blob();
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: open ? "" : filename });
  if (open) window.open(url, "_blank");
  else a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* One small cache shared by every read. Any write calls invalidate(), which refetches what is on screen. */
const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
let version = 0;
export function invalidate() {
  version++;
  cache.clear();
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export function useApi<T>(path: string | null) {
  const v = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<{ data?: T; error?: ApiError; path: string | null }>({ path: null });
  const [retry, setRetry] = useState(0);
  const last = useRef<T | undefined>(undefined);
  useEffect(() => {
    if (!path) return;
    const hit = cache.get(path) as T | undefined;
    if (hit) { last.current = hit; setState({ data: hit, path }); return; }
    const abort = new AbortController();
    call(path, { signal: abort.signal }).then((r) => r.json()).then((data: T) => {
      cache.set(path, data);
      last.current = data;
      setState({ data, path });
    }).catch((error) => { if (error.name !== "AbortError") setState({ error, path }); });
    return () => abort.abort();
  }, [path, v, retry]);
  const fresh = state.path === path;
  return {
    data: path ? (fresh ? state.data : (cache.get(path) as T | undefined)) : undefined,
    previous: last.current, error: fresh ? state.error : undefined,
    loading: !!path && !fresh, reload: useCallback(() => setRetry((r) => r + 1), []),
  };
}

export const query = (params: Record<string, unknown>) => {
  const q = new URLSearchParams();
  for (const [k, val] of Object.entries(params)) if (val !== "" && val !== null && val !== undefined) q.set(k, String(val));
  const s = q.toString();
  return s ? `?${s}` : "";
};
