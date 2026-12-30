let currency = "INR";
export const setCurrency = (c: string) => { currency = c; };
const symbol = () => (currency === "INR" ? "₹" : currency === "USD" ? "$" : "");
const suffix = () => (currency === "units" ? " units" : "");
const locale = () => (currency === "INR" ? "en-IN" : "en-US");

export const money = (v: number) => symbol() + v.toLocaleString(locale(), { maximumFractionDigits: Number.isInteger(v) ? 0 : 2, minimumFractionDigits: Number.isInteger(v) ? 0 : 2 }) + suffix();

/** 48,50,000 -> ₹48.5 lakh. Other currencies use K and M. */
export function brief(v: number, long = false) {
  const steps: [number, string][] = currency === "INR" ? [[1e7, long ? " crore" : " Cr"], [1e5, long ? " lakh" : " L"], [1e3, "K"]] : [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, unit] of steps) if (Math.abs(v) >= size) return symbol() + (v / size).toFixed(v / size >= 100 ? 0 : v / size >= 10 ? 1 : 2).replace(/\.0+$|(\.\d*[1-9])0+$/, "$1") + unit;
  return symbol() + Math.round(v).toLocaleString(locale());
}
const dtf = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", ...o });
const D = dtf({ day: "2-digit", month: "short" }), DY = dtf({ day: "2-digit", month: "short", year: "numeric" });
const T = dtf({ hour: "2-digit", minute: "2-digit" }), TS = dtf({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const day = (s: string) => D.format(new Date(s));
export const date = (s: string | null) => (s ? DY.format(new Date(s)) : "Not recorded");
export const time = (s: string) => T.format(new Date(s));
export const stamp = (s: string | null) => (s ? `${D.format(new Date(s))}, ${T.format(new Date(s))}` : "None");
export const fullStamp = (s: string) => `${DY.format(new Date(s))}, ${TS.format(new Date(s))} IST`;
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
export const duration = (m: number) => (m < 1 ? "under 1 min" : m < 90 ? `${Math.round(m)} min` : m < 2880 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`);
export const kindLabel: Record<string, string> = { bank_account: "Bank account", merchant: "Merchant", beneficiary: "Beneficiary", device: "Device", phone: "Phone number" };
export const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((w) => w[0]).join("");
