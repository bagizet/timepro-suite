import { useEffect, useState } from "react";
import Papa from "papaparse";
import * as XLSX from "xlsx";
import { getAll, batchUpsert } from "../services/db";
import { basicTime, calcSMV, outputPerHour, round3 } from "../utils/calc";

const REQUIRED_ART = ["kategori", "jenis_produk", "brand", "artikel", "global_code"];
const REQUIRED_SMV = ["kategori", "jenis_produk", "brand", "artikel", "global_code", "size", "elemen"];

const keyOfArt = (r) =>
  `${(r.global_code || "").trim()}__${(r.artikel || "").trim().toUpperCase()}`.replace(/[^A-Z0-9]+/g, "_");
const keyOfSmv = (r) =>
  `${r.jenisProduk}|${r.brand}|${r.artikel}|${r.size}|${r.element}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

const guessWc = (el) => {
  const e = (el || "").toUpperCase();
  if (e.includes("QUILTING") || e.includes("LAMINASI")) return "quilting & single needle";
  if (e.includes("EMBRO")) return "embroidery";
  if (e.includes("COILING") || e.includes("ASSEMBLER")) return "coiler & assembler tembak pocket";
  if (e.includes("TAPE EDGE")) return "tape edge & jahit";
  if (e.includes("PACKING") || e.includes("QC")) return "packing & roll pack";
  if (e.includes("LEM") || e.includes("PASANG") || e.includes("CUTTING LAYER")) return "persiapan layer, lem dan tembak";
  if (e.includes("JAHIT") || e.includes("OBRAS") || e.includes("CUTTING")) return "Panel & Cover sewing";
  return "";
};

// ===== PEMBACA FILE UNIFIED: XLSX / XLS / CSV =====
const rowsFromSheet = (wb) => {
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  const rawHeaders = (grid[0] || []).map((h) => String(h || "").trim());
  return grid.slice(1)
    .map((row) => {
      const obj = {};
      rawHeaders.forEach((h, i) => {
        const k = h.toLowerCase().replace(/\s+/g, "_");
        if (k) obj[k] = String(row[i] ?? "").trim();
      });
      return obj;
    })
    .filter((o) => Object.values(o).some((v) => v !== ""));
};

const readTableFile = (file, onRows) => {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "csv") {
    Papa.parse(file, { header: true, skipEmptyLines: true, complete: (res) => onRows(res.data) });
  } else if (ext === "xlsx" || ext === "xls") {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const wb = XLSX.read(new Uint8Array(ev.target.result), { type: "array" });
      onRows(rowsFromSheet(wb));
    };
    reader.readAsArrayBuffer(file);
  } else {
    alert("Format tidak didukung. Gunakan .xlsx, .xls, atau .csv");
  }
};

// ===== ATURAN QA =====
const qaArt = (r) => {
  const reasons = REQUIRED_ART.filter((k) => !(r[k] || "").trim()).map((k) => `kolom ${k} kosong`);
  const gc = (r.global_code || "").trim().toUpperCase();
  if (gc && !/^[A-Z0-9]{6,}$/.test(gc)) reasons.push(`global_code format aneh: ${r.global_code}`);
  const st = (r.status || "").trim().toUpperCase();
  if (st && st !== "ACTIVE" && st !== "INACTIVE") reasons.push(`status tidak dikenal: ${r.status}`);
  const wm = (r.waktu_makro || "").trim();
  if (wm && isNaN(parseFloat(wm.replace(",", ".")))) reasons.push(`waktu_makro bukan angka: ${r.waktu_makro}`);
  return reasons;
};

const qaSmv = (r) => {
  const reasons = REQUIRED_SMV.filter((k) => !(r[k] || "").trim()).map((k) => `kolom ${k} kosong`);
  const t = parseFloat((r.cycle1 || "").replace(",", "."));
  if (!(t > 0)) reasons.push(`cycle1 bukan angka > 0: ${r.cycle1 || "(kosong)"}`);
  const rating = parseFloat(r.rating || "100");
  if (isNaN(rating) || rating < 1 || rating > 300) reasons.push(`rating di luar 1-300: ${r.rating}`);
  const allow = parseFloat(r.allowance || "0");
  if (isNaN(allow) || allow < 0 || allow > 100) reasons.push(`allowance di luar 0-100: ${r.allowance}`);
  return reasons;
};

const downloadRejected = (list, filename) => {
  if (!list.length) return;
  const headers = Object.keys(list[0].raw);
  const aoa = [
    [...headers, "alasan_ditolak"],
    ...list.map((x) => [...headers.map((h) => x.raw[h] ?? ""), x.reasons.join(" | ")]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = headers.map(() => ({ wch: 18 })).concat([{ wch: 60 }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Ditolak");
  XLSX.writeFile(wb, filename);
};

export default function ImportPage() {
  const [artPreview, setArtPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [wcs, setWcs] = useState([]);
  const [smvPreview, setSmvPreview] = useState(null);
  const [smvBusy, setSmvBusy] = useState(false);
  const [smvMsg, setSmvMsg] = useState("");

  useEffect(() => { (async () => setWcs((await getAll("workcenters")).filter((w) => w.active)))(); }, []);

  const findWc = (name, el) =>
    wcs.find((w) => (w.name || "").toLowerCase() === (name || "").trim().toLowerCase()) ||
    wcs.find((w) => (w.name || "").toLowerCase() === guessWc(el).toLowerCase());

  // ===== IMPORT ARTICLES =====
  const onFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setMsg(""); setArtPreview(null);
    readTableFile(file, async (data) => {
      const existing = new Set((await getAll("articles")).map((r) => r.id));
      const seen = new Set();
      const valid = []; const rejected = [];
      data.forEach((r, i) => {
        const line = i + 2;
        const reasons = qaArt(r);
        if (reasons.length) { rejected.push({ line, raw: r, reasons }); return; }
        const key = keyOfArt(r);
        const action = (existing.has(key) || seen.has(key)) ? "UPDATE" : "NEW";
        seen.add(key);
        valid.push({ line, raw: r, action });
      });
      setArtPreview({ valid, rejected });
      if (rejected.length) alert(`QA menahan ${rejected.length} baris Articles yang aneh — tidak akan diimport, bisa didownload untuk diperbaiki.\n✅ ${valid.length} baris bersih siap diimport.`);
    });
    e.target.value = "";
  };

  const doImport = async () => {
    if (!artPreview || !artPreview.valid.length) return;
    setBusy(true); setMsg("");
    const ok = artPreview.valid.map((r) => ({
      docId: keyOfArt(r.raw),
      kategori: r.raw.kategori.trim(),
      jenisProduk: r.raw.jenis_produk.trim(),
      brand: r.raw.brand.trim().toUpperCase(),
      namaArtikel: r.raw.artikel.trim().toUpperCase(),
      globalCode: (r.raw.global_code || "").trim(),
      tampilan: (r.raw.tampilan || "").trim(),
      lineProduksi: (r.raw.line_produksi || "").trim(),
      waktuMakro: parseFloat((r.raw.waktu_makro || "0").replace(",", ".")) || 0,
      status: (r.raw.status || "ACTIVE").trim().toUpperCase() === "INACTIVE" ? "INACTIVE" : "ACTIVE",
      pic: (r.raw.pic || "").trim(),
      updatedAt: new Date().toISOString(),
    }));
    await batchUpsert("articles", ok, "docId");
    setMsg(`✅ ${ok.length} artikel berhasil diimport ke Firestore.`);
    setBusy(false);
    setArtPreview(null);
  };

  // ===== IMPORT SMV / OPC =====
  const onSmvFile = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    setSmvMsg(""); setSmvPreview(null);
    readTableFile(f, (data) => {
      const valid = []; const rejected = [];
      data.forEach((r, i) => {
        const line = i + 2;
        const reasons = qaSmv(r);
        if (reasons.length) { rejected.push({ line, raw: r, reasons }); return; }
        const t = parseFloat((r.cycle1 || "").replace(",", ".")) || 0;
        const rating = parseFloat(r.rating || "100") || 100;
        const allow = parseFloat(r.allowance || "0") || 0;
        const el = (r.elemen || "").trim();
        const wc = findWc(r.workcenter, el);
        const ot = round3(t);
        const bt = round3(basicTime(ot, rating));
        const s = round3(calcSMV(bt, allow));
        valid.push({
          kategori: (r.kategori || "").trim(), jenisProduk: (r.jenis_produk || "").trim(),
          brand: (r.brand || "").trim(), artikel: (r.artikel || "").trim(),
          globalCode: (r.global_code || "").trim(), size: (r.size || "").trim(),
          element: el, pic: (r.pic || "").trim(), wcId: wc?.id || "",
          cycles: t > 0 ? [t] : [], rating, allowanceType: "LIGHT", allowance: allow,
          ot, bt, smv: s, output: round3(outputPerHour(s)), source: "EXCEL",
          updatedAt: new Date().toISOString(),
          docId: keyOfSmv({ jenisProduk: (r.jenis_produk || "").trim(), brand: (r.brand || "").trim(), artikel: (r.artikel || "").trim(), size: (r.size || "").trim(), element: el }),
        });
      });
      setSmvPreview({ valid, rejected, wcAssigned: valid.filter((x) => x.wcId).length });
      if (rejected.length) alert(`QA menahan ${rejected.length} baris SMV yang aneh — tidak akan diimport, bisa didownload untuk diperbaiki.\n✅ ${valid.length} baris bersih siap diimport.`);
    });
    e.target.value = "";
  };

  const doSmvImport = async () => {
    if (!smvPreview || !smvPreview.valid.length) return;
    setSmvBusy(true); setSmvMsg("");
    await batchUpsert("smv", smvPreview.valid, "docId");
    setSmvMsg(`✅ ${smvPreview.valid.length} baris SMV berhasil diimport (work center ikut terbaca).`);
    setSmvBusy(false);
    setSmvPreview(null);
  };

  return (
    <div className="space-y-4 max-w-5xl">
      {/* ===== ARTICLES ===== */}
      <div className="bg-white rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-800 mb-1">Import Articles (Excel/CSV)</h2>
        <p className="text-sm text-slate-500 mb-4">
          Kolom wajib: {REQUIRED_ART.join(", ")}. Kunci upsert = global_code + nama artikel.
          Nama artikel & brand otomatis HURUF BESAR. Semua baris diaudit QA dulu sebelum masuk.
        </p>
        <input type="file" accept=".xlsx,.xls,.csv" onChange={onFile} className="mb-4 text-sm" />

        {artPreview && (
          <>
            <div className="flex flex-wrap gap-2 mb-3 text-sm font-semibold">
              <span className="bg-green-100 text-green-700 px-3 py-1 rounded">NEW: {artPreview.valid.filter((r) => r.action === "NEW").length}</span>
              <span className="bg-blue-100 text-blue-700 px-3 py-1 rounded">UPDATE: {artPreview.valid.filter((r) => r.action === "UPDATE").length}</span>
              <span className="bg-red-100 text-red-700 px-3 py-1 rounded">DITOLAK: {artPreview.rejected.length}</span>
            </div>
            {artPreview.rejected.length > 0 && (
              <div className="overflow-auto max-h-[30vh] border rounded mb-3">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>{["Baris", "Artikel", "Global Code", "Alasan Ditolak"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {artPreview.rejected.slice(0, 200).map((x) => (
                      <tr key={x.line} className="border-t bg-red-50">
                        <td className="px-3 py-1">{x.line}</td>
                        <td className="px-3 py-1">{x.raw.artikel || "(kosong)"}</td>
                        <td className="px-3 py-1">{x.raw.global_code || "(kosong)"}</td>
                        <td className="px-3 py-1 text-red-700">{x.reasons.join(" | ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button disabled={busy || !artPreview.valid.length} onClick={doImport}
                className="bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-slate-900 font-bold rounded px-6 py-2">
                {busy ? "Mengimport..." : `Import ${artPreview.valid.length} Baris Valid`}
              </button>
              <button disabled={!artPreview.rejected.length}
                onClick={() => downloadRejected(artPreview.rejected, `articles_ditolak_${new Date().toISOString().slice(0, 10)}.xlsx`)}
                className="bg-red-500 hover:bg-red-600 disabled:opacity-40 text-white font-bold rounded px-4 py-2">
                Download Baris Ditolak (Excel)
              </button>
              <button onClick={() => setArtPreview(null)} className="border rounded px-4 py-2 text-sm">Batal</button>
            </div>
          </>
        )}
        {msg && <p className="mt-3 text-sm font-semibold text-green-700">{msg}</p>}
      </div>

      {/* ===== SMV / OPC ===== */}
      <div className="bg-white rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-800 mb-1">Import SMV / OPC (Time Study) (Excel/CSV)</h2>
        <p className="text-sm text-slate-500 mb-4">
          Kolom: {REQUIRED_SMV.join(", ")}, pic, <b>workcenter</b> (opsional), cycle1, rating, allowance.
          Work center dicocokkan dengan nama di Master Data; kalau kosong sistem menebak; kalau tetap tidak cocok baris TETAP masuk tanpa WC (bisa diisi kemudian). Semua baris diaudit QA dulu.
        </p>
        <input type="file" accept=".xlsx,.xls,.csv" onChange={onSmvFile} className="mb-4 text-sm" />

        {smvPreview && (
          <>
            <div className="flex flex-wrap gap-2 mb-3 text-sm font-semibold">
              <span className="bg-green-100 text-green-700 px-3 py-1 rounded">VALID: {smvPreview.valid.length}</span>
              <span className="bg-purple-100 text-purple-700 px-3 py-1 rounded">WC ter-assign: {smvPreview.wcAssigned}</span>
              <span className="bg-red-100 text-red-700 px-3 py-1 rounded">DITOLAK: {smvPreview.rejected.length}</span>
            </div>
            {smvPreview.rejected.length > 0 && (
              <div className="overflow-auto max-h-[30vh] border rounded mb-3">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>{["Baris", "Artikel", "Elemen", "Size", "Alasan Ditolak"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {smvPreview.rejected.slice(0, 200).map((x) => (
                      <tr key={x.line} className="border-t bg-red-50">
                        <td className="px-3 py-1">{x.line}</td>
                        <td className="px-3 py-1">{x.raw.artikel || "(kosong)"}</td>
                        <td className="px-3 py-1">{x.raw.elemen || "(kosong)"}</td>
                        <td className="px-3 py-1">{x.raw.size || "(kosong)"}</td>
                        <td className="px-3 py-1 text-red-700">{x.reasons.join(" | ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button disabled={smvBusy || !smvPreview.valid.length} onClick={doSmvImport}
                className="bg-blue-500 hover:bg-blue-600 disabled:opacity-40 text-white font-bold rounded px-6 py-2">
                {smvBusy ? "Mengimport..." : `Import ${smvPreview.valid.length} Baris SMV Valid`}
              </button>
              <button disabled={!smvPreview.rejected.length}
                onClick={() => downloadRejected(smvPreview.rejected, `smv_ditolak_${new Date().toISOString().slice(0, 10)}.xlsx`)}
                className="bg-red-500 hover:bg-red-600 disabled:opacity-40 text-white font-bold rounded px-4 py-2">
                Download Baris Ditolak (Excel)
              </button>
              <button onClick={() => setSmvPreview(null)} className="border rounded px-4 py-2 text-sm">Batal</button>
            </div>
          </>
        )}
        {smvMsg && <p className="mt-3 text-sm font-semibold text-green-700">{smvMsg}</p>}
      </div>
    </div>
  );
}