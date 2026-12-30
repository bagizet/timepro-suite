import * as XLSX from "xlsx";
import { getAll } from "../services/db";

const SIZES = ["200 x 090", "200 x 100", "200 x 120", "190 x 140", "200 x 140", "200 x 160", "200 x 180", "200 x 200"];
const HEAD = ["REVISION NUMBER", "LOCATION", "PRODUCT", "BRAND", "ARTICLE", "LINE CLASSIFICATION", "GLOBAL CODE",
  "DETAIL OPERATION", "EQUIPMENT", "PARENT CODE", "WORK CENTER", "BP", ...SIZES, "P/K"];
const up = (s) => String(s ?? "").trim().toUpperCase();
const keyOf = (...v) => v.map(up).join("|");

const lineClass = (article, lines) => {
  const names = [article?.lineProduksi, ...lines.filter((l) => up(l.baseArticle) === up(article?.namaArtikel)).map((l) => l.name)];
  const found = names.map(up).join(" ").match(/HIGH|MID|LOW/)?.[0];
  return found ? { HIGH: "HIGH END", MID: "MIDDLE END", LOW: "LOW END" }[found] : up(article?.lineProduksi);
};

export async function exportAllCycleTime({ revision, location }) {
  const [smv, articles, wcs, maps, lines, revs] = await Promise.all(["smv", "articles", "workcenters", "elemMap", "lines", "artRevisions"].map(getAll));
  const artBy = new Map(articles.map((a) => [keyOf(a.jenisProduk, a.brand, a.namaArtikel), a]));
  const wcBy = new Map(wcs.map((w) => [w.id, w]));
  const codeBy = new Map(maps.map((m) => [keyOf(m.jenisProduk, m.brand, m.artikel, m.element), m.producesCode]));
  const rows = new Map();
  const skipped = new Set();

  // baris "SEMUA" diproses dulu agar nilai per ukuran menimpanya
  [...smv].sort((a, b) => (b.size === "SEMUA") - (a.size === "SEMUA")).forEach((r) => {
    if (r.size !== "SEMUA" && !SIZES.includes(r.size)) return skipped.add(r.size);
    const key = keyOf(r.jenisProduk, r.brand, r.artikel, r.element);
    const row = rows.get(key) || { times: {} };
    row.src = r;
    (r.size === "SEMUA" ? SIZES : [r.size]).forEach((s) => { row.times[s] = Number(r.smv) || 0; });
    rows.set(key, row);
  });
  if (!rows.size) throw new Error("Belum ada data cycle time.");

  const data = [...rows.entries()].sort(([a], [b]) => a.localeCompare(b, "id", { numeric: true })).map(([key, { src: r, times }]) => {
    const art = artBy.get(keyOf(r.jenisProduk, r.brand, r.artikel));
    const wc = wcBy.get(r.wcId);
    const element = r.opcNo ? r.element.replace(`${r.opcNo} - `, "") : r.element;
    const last = Math.max(-1, ...revs.filter((x) => x.status === "Disetujui" && up(x.artikel) === up(r.artikel)).map((x) => x.no));
    return [last < 0 ? revision : String(last).padStart(2, "0"), location, up(r.jenisProduk), up(r.brand), up(r.artikel), lineClass(art, lines), up(art?.globalCode || r.globalCode),
      up(element), up(r.opcStation), codeBy.get(key) || "", up(wc?.name), up(wc?.branchPlant).slice(-2),
      ...SIZES.map((s) => times[s] ?? null), r.jenisWaktu || "P"];
  });

  const ws = XLSX.utils.aoa_to_sheet([HEAD, ...data]);
  data.forEach((d, i) => {
    const n = i + 2;
    // sama dengan rumus template: semua ukuran sama = K
    const t = d.slice(12, 20);
    if (t.every((v) => v !== null)) ws[`U${n}`] = { t: "s", f: `IF(COUNTIF(M${n}:T${n},M${n})=8,"K","P")`, v: t.every((v) => v === t[0]) ? "K" : "P" };
  });
  ws["!cols"] = [18, 12, 20, 20, 24, 20, 18, 34, 24, 20, 36, 6, ...SIZES.map(() => 11), 6].map((wch) => ({ wch }));
  ws["!autofilter"] = { ref: `A1:U${data.length + 1}` };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "SHEET");
  XLSX.writeFile(wb, `CycleTime_All_${new Date().toLocaleDateString("sv-SE")}.xlsx`);
  return { rows: data.length, skipped: [...skipped] };
}
