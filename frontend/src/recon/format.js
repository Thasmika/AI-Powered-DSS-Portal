export const fmtQty = (v) => {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  const r = Math.round(v);
  if (r === 0) return Math.abs(v) > 0.0000001 ? v.toFixed(3) : "-";
  return r.toLocaleString("en-US");
};

export const fmtLines = (v) => {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  return v === 0 ? "-" : v.toLocaleString("en-US");
};

export const fmtNum = (v, d = 3) =>
  v === null || v === undefined ? "" : typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: d }) : v;

/** Korber "Downloaded Date" looks like 30/11/2026 06:16:47 -> ISO date */
export const parseDownloaded = (s) => {
  const m = (s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};

export const isoWeek = (iso) => {
  const d = new Date(iso + "T00:00:00Z");
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
};

export const longDate = (iso) => {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
};
