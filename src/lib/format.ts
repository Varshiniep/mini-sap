export function fmtDate(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function fmtDateTime(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function fmtQty(n: unknown) {
  if (n === null || n === undefined) return "";
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-IN", { maximumFractionDigits: 3 }) : String(n);
}

/** ISO yyyy-mm-dd for a DATE column (Prisma returns midnight UTC). */
export function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export const VENDOR_CATEGORY_LABEL: Record<string, string> = {
  LOCAL: "Local",
  DOMESTIC: "Domestic",
  IMPORT_KD: "Imported / KD",
};

export function qs(base: Record<string, string | undefined>, patch: Record<string, string | number | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** A yyyy-mm-dd from the query string, or the fallback (today). */
export function pickDate(v: string | string[] | undefined, fallback: string) {
  const s = Array.isArray(v) ? v[0] : v;
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : fallback;
}

export function addDays(iso: string, n: number) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}
