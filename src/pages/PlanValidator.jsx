import { useEffect, useMemo, useState, useRef } from "react";
import { getAll, getWhere, saveDoc, removeDoc, batchUpsert, patchDoc } from "../services/db";
import { round3 } from "../utils/calc";
import { parseSize, matchArtikelByCode, totalSmv, bottleneckBP } from "../utils/capacity";
import { usePageState } from "../context/PageStateContext";
import Papa from "papaparse";
import * as XLSX from "xlsx";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const slug = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const linesOf = (t) => (t || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "");
const shiftOf = (v) => (!v ? "Shift 1" : /^\d+$/.test(v) ? `Shift ${v}` : v);
const fmt1 = (n) => { const num = Number(n); if (isNaN(num)) return "0"; return num.toFixed(1); };

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
export default function PlanValidator() {
  const [tab, setTab] = usePageState("pv.tab", "input");
  const [articles, setArticles] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [configs, setConfigs] = useState([]);
  const [plans, setPlans] = useState([]);
  const [lines, setLines] = useState([]);
  const [smvCache, setSmvCache] = useState({});
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [bp, setBp] = usePageState("pv.bp", "");
  const [shift, setShift] = usePageState("pv.shift", "Shift 1");
  const [line, setLine] = usePageState("pv.line", "");
  const [inputMode, setInputMode] = useState("row"); // row | paste | import
  const [rows, setRows] = useState([]);
  const [pasteText, setPasteText] = useState("");
  const [pastePreview, setPastePreview] = useState([]);
  const [searchQ, setSearchQ] = useState("");
  const [filterShift, setFilterShift] = useState("");
  const [filterLine, setFilterLine] = useState("");
  const [selectedRows, setSelectedRows] = useState(new Set());
  const [editingRow, setEditingRow] = useState(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    (async () => {
      setArticles(await getAll("articles"));
      setWcs(await getAll("workcenters"));
      setConfigs(await getAll("prodConfig"));
      setLines(await getAll("lines"));
      setPlans(await getAll("productionPlan"));
    })();
  }, []);

  const cfg = configs.find((c) => c.id === bp);
  const reducePct = Number(cfg?.reducePct ?? cfg?.effPct ?? 0);

  const branchPlantOptions = useMemo(() => {
    const set = new Set(wcs.map((w) => (w.branchPlant || "").trim()).filter(Boolean));
    configs.forEach((c) => { if (c.branchPlant) set.add(c.branchPlant.trim()); });
    lines.forEach((l) => { if (l.branchPlant) set.add(l.branchPlant.trim()); });
    return [...set].sort();
  }, [wcs, configs, lines]);

  const lineOptions = useMemo(() => {
    if (!bp) return [];
    return lines.filter((l) => l.branchPlant?.toUpperCase() === bp.toUpperCase() && l.active !== false)
      .map((l) => l.name).filter(Boolean).sort();
  }, [lines, bp]);

  const shiftOptions = useMemo(() => {
    if (!cfg) return ["Shift 1", "Shift 2", "Shift 3"];
    return (cfg.shifts || []).map((s) => s.name).filter(Boolean);
  }, [cfg]);

  const addRow = () => {
    setRows([...rows, { id: Date.now().toString(), item: "", qty: 0, noWo: "", nama: "", size: "", artikel: "", ket: "", shift, line }]);
  };

  const updateRow = (id, field, value) => {
    setRows(rows.map((r) => {
      if (r.id !== id) return r;
      const updated = { ...r, [field]: value };
      if (field === "item" && value) {
        const match = matchArtikelByCode(articles, value);
        if (match) {
          updated.artikel = match.namaArtikel || "";
          updated.nama = match.namaArtikel || "";
          updated.size = parseSize(value);
        }
      }
      return updated;
    }));
  };

  const removeRow = (id) => setRows(rows.filter((r) => r.id !== id));

  const duplicateRow = (id) => {
    const row = rows.find((r) => r.id === id);
    if (row) setRows([...rows, { ...row, id: Date.now().toString(), noWo: "" }]);
  };

  const parsePaste = () => {
    if (!pasteText.trim()) { setPastePreview([]); return; }
    const rawLines = linesOf(pasteText);
    const parsed = rawLines.map((l) => {
      const parts = l.split(/\t|,|;/).map((c) => c.trim());
      const item = parts.find((c) => /^[A-Z]{2,4}\d{6,}/i.test(c)) || parts[0] || "";
      const qtyStr = parts.find((c) => /^\d+([.,]\d+)?$/.test(c) && c !== parts[0]) || "0";
      const qty = parseFloat(qtyStr.replace(",", ".")) || 0;
      const noWo = parts.find((c) => /^WO\d+/i.test(c)) || "";
      const match = matchArtikelByCode(articles, item);
      return {
        id: Date.now().toString() + Math.random(),
        item, qty, noWo,
        nama: match?.namaArtikel || "",
        artikel: match?.namaArtikel || "",
        size: parseSize(item),
        ket: "", shift, line
      };
    }).filter((r) => r.item);
    setPastePreview(parsed);
  };

  const commitPaste = async () => {
    if (!pastePreview.length) return alert("Tidak ada data untuk di-commit!");
    const final = pastePreview.map((r) => ({ ...r, shift, line }));
    await commitRows(final);
    setPastePreview([]);
    setPasteText("");
    alert(`✅ ${final.length} Work Order berhasil di-commit!`);
  };

  const onImport = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!bp) return alert("Pilih Branch Plant dulu!");
    const ext = f.name.split(".").pop().toLowerCase();
    let raw = [];
    if (ext === "csv") {
      Papa.parse(f, {
        header: true, skipEmptyLines: true,
        complete: async (res) => {
          raw = res.data.map((r) => parseImportRow(r));
          await commitRows(raw);
          alert(`✅ ${raw.length} Work Order dari CSV.`);
        }
      });
    } else if (ext === "xlsx" || ext === "xls") {
      const data = await f.arrayBuffer();
      const wb = XLSX.read(data, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(ws);
      raw = json.map((r) => parseImportRow(r));
      await commitRows(raw);
      alert(`✅ ${raw.length} Work Order dari Excel.`);
    } else {
      alert("Format tidak didukung! Gunakan CSV atau XLSX.");
    }
    e.target.value = "";
  };

  const parseImportRow = (r) => {
    const get = (...ks) => {
      for (const k of ks) {
        const key = Object.keys(r).find((x) => x.toLowerCase().replace(/[^a-z0-9]/g, "") === k);
        if (key && String(r[key] ?? "").trim() !== "") return String(r[key]).trim();
      }
      return "";
    };
    const item = get("itemnumber", "item", "kode", "kodebarang");
    const match = matchArtikelByCode(articles, item);
    return {
      id: Date.now().toString() + Math.random(),
      item,
      qty: parseFloat((get("qty", "qtty", "quantity") || "").replace(",", ".")) || 0,
      noWo: get("nowo", "wo", "workorder"),
      nama: match?.namaArtikel || get("namabarang", "nama", "description"),
      artikel: match?.namaArtikel || "",
      size: parseSize(item),
      ket: get("keterangan", "ket", "remarks"),
      shift: get("shift") || shift,
      line: get("lineproduksi", "line") || line
    };
  };

  const ensureSmv = async (nama) => {
    if (smvCache[nama]) return smvCache[nama];
    const rows = await getWhere("smv", "artikel", nama);
    setSmvCache((c) => ({ ...c, [nama]: rows }));
    return rows;
  };

  const ensureConfig = async (shiftNames, lineNames) => {
    const base = cfg || { id: bp, branchPlant: bp, area: "", reducePct: 0, effPct: 0, shifts: [], lines: [], eqRefs: [] };
    const E = Number(base.reducePct ?? base.effPct ?? 0);
    let changed = false;
    const shifts = [...(base.shifts || [])];
    const linesCfg = [...(base.lines || [])];
    shiftNames.forEach((n) => { if (n && !shifts.some((s) => s.name === n)) { shifts.push({ name: n, gross: 480, nett: Math.round((480 * (100 - E)) / 100) }); changed = true; } });
    lineNames.forEach((n) => { if (n && !linesCfg.some((l) => l.name === n)) { linesCfg.push({ name: n, ops: 0 }); changed = true; } });
    if (changed) {
      await saveDoc("prodConfig", base.id, { ...base, shifts, lines: linesCfg });
      setConfigs(await getAll("prodConfig"));
    }
    return changed;
  };

  const enrich = (docs, cfgNow, smvBy) => docs.map((d) => {
    if (!d.artikel) return d;
    const smvRows = smvBy[d.artikel] || [];
    const smv = totalSmv(smvRows, d.artikel, d.size);
    const bn = bottleneckBP(smvRows, d.artikel, d.size, wcs, bp);
    const bnLoad = round3((bn.ct || 0) * d.qty);
    const ref = (cfgNow?.eqRefs || []).find((r) => r.wcId === bn.wcId);
    const eq = ref && ref.ct > 0 ? round3(bnLoad / ref.ct) : 0;
    return { ...d, smv, required: round3(smv * d.qty), bnLoad, eq, bnWc: bn.wcId || "" };
  });

  const commitRows = async (rawRows) => {
    if (!bp || !date) return alert("Pilih Branch Plant & Tanggal Produksi dulu!");
    const docs = rawRows.map((r, i) => ({
      docId: slug(`${date}|${bp}|${r.noWo || i}|${r.item}`),
      date, bp, shift: shiftOf(r.shift), line: r.line || line || "",
      noWo: r.noWo || "", noSpk: r.noSpk || "", item: r.item, nama: r.nama || "",
      size: r.size || parseSize(r.item), qty: r.qty, ket: r.ket || "",
      artikel: r.artikel || (matchArtikelByCode(articles, r.item) || {}).namaArtikel || "",
      smv: 0, required: 0, bnLoad: 0, eq: 0, bnWc: "", savedAt: new Date().toISOString(),
    })).filter((d) => d.item && d.qty);
    if (!docs.length) return 0;
    await ensureConfig([...new Set(docs.map((d) => d.shift))], [...new Set(docs.map((d) => d.line))]);
    const cfgNow = (await getAll("prodConfig")).find((c) => c.id === bp);
    const uniq = [...new Set(docs.filter((d) => d.artikel).map((d) => d.artikel))];
    const smvBy = {};
    for (const a of uniq) smvBy[a] = await ensureSmv(a);
    const final = enrich(docs, cfgNow, smvBy);
    await batchUpsert("productionPlan", final, "docId");
    setPlans(await getAll("productionPlan"));
    return final.length;
  };

  const commitAllRows = async () => {
    if (!rows.length) return alert("Belum ada row untuk di-commit!");
    const invalid = rows.filter((r) => !r.item || !r.qty);
    if (invalid.length) return alert(`${invalid.length} row tidak valid (item/qty kosong)!`);
    const n = await commitRows(rows);
    alert(`✅ ${n} Work Order berhasil di-commit!`);
    setRows([]);
  };

  const clearRows = () => { if (window.confirm("Hapus semua row input?")) setRows([]); };

  const downloadTemplate = () => {
    const template = [
      { "Kode Barang": "KME0021100116425200160", "Qty Plan": 500, "No WO": "WO001", "Shift": "Shift 1", "Line": "HIGH END", "Keterangan": "" },
      { "Kode Barang": "KML0020900113905200160", "Qty Plan": 300, "No WO": "WO002", "Shift": "Shift 1", "Line": "HIGH END", "Keterangan": "" },
    ];
    const ws = XLSX.utils.json_to_sheet(template);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.writeFile(wb, `Template_PlanValidator_${bp || "BP"}.xlsx`);
  };

  const viewPlans = useMemo(() => plans
    .filter((p) => p.bp === bp && (!date || p.date === date))
    .filter((p) => !filterShift || p.shift === filterShift)
    .filter((p) => !filterLine || p.line === filterLine)
    .filter((p) => !searchQ || `${p.item} ${p.nama} ${p.noWo}`.toLowerCase().includes(searchQ.toLowerCase()))
    .sort((a, b) => `${a.shift}${a.line}`.localeCompare(`${b.shift}${b.line}`)),
    [plans, bp, date, filterShift, filterLine, searchQ]);

  const groups = useMemo(() => {
    const m = {};
    viewPlans.forEach((p) => {
      const k = `${p.shift}|${p.line}`;
      if (!m[k]) m[k] = { shift: p.shift, line: p.line, req: 0, rows: 0 };
      m[k].req = round3(m[k].req + (p.required || 0));
      m[k].rows++;
    });
    return Object.values(m).map((g) => {
      const sh = (cfg?.shifts || []).find((s) => s.name === g.shift);
      const ln = (cfg?.lines || []).find((l) => l.name === g.line);
      const nat = sh?.nett ?? (sh ? Math.round((sh.gross * (100 - reducePct)) / 100) : 0);
      const avail = (ln?.ops || 0) * nat;
      const util = avail > 0 ? Math.round((g.req / avail) * 1000) / 10 : 0;
      return { ...g, hc: ln?.ops || 0, nat, avail, util, verdict: !ln || !sh || avail === 0 ? "UNCONFIGURED" : util > 100 ? "OVER CAPACITY" : util >= 85 ? "MARGINAL" : "FEASIBLE" };
    });
  }, [viewPlans, cfg]);

  const setHc = async (lineName, ops) => {
    if (!cfg) return;
    const exists = (cfg.lines || []).some((l) => l.name === lineName);
    const linesCfg = exists
      ? cfg.lines.map((l) => (l.name === lineName ? { ...l, ops: Number(ops) || 0 } : l))
      : [...(cfg.lines || []), { name: lineName, ops: Number(ops) || 0 }];
    await saveDoc("prodConfig", cfg.id, { ...cfg, lines: linesCfg });
    setConfigs(await getAll("prodConfig"));
  };

  const deletePlan = async (id) => {
    if (!window.confirm("Hapus Work Order ini?")) return;
    await removeDoc("productionPlan", id);
    setPlans(await getAll("productionPlan"));
  };

  const duplicatePlan = async (p) => {
    const newDoc = { ...p, docId: slug(`${date}|${bp}|${p.noWo || "DUP"}|${p.item}`), noWo: p.noWo + "-DUP", savedAt: new Date().toISOString() };
    await saveDoc("productionPlan", newDoc.docId, newDoc);
    setPlans(await getAll("productionPlan"));
  };

  const batchAction = async (action) => {
    if (!selectedRows.size) return alert("Pilih minimal 1 WO!");
    if (action === "delete") {
      if (!window.confirm(`Hapus ${selectedRows.size} WO?`)) return;
      for (const id of selectedRows) await removeDoc("productionPlan", id);
    } else if (action === "changeShift") {
      const newShift = prompt("Shift baru (misal: Shift 2):");
      if (!newShift) return;
      for (const id of selectedRows) {
        const p = plans.find((x) => x.id === id);
        if (p) await patchDoc("productionPlan", id, { shift: shiftOf(newShift) });
      }
    } else if (action === "changeLine") {
      const newLine = prompt("Line baru:");
      if (!newLine) return;
      for (const id of selectedRows) {
        const p = plans.find((x) => x.id === id);
        if (p) await patchDoc("productionPlan", id, { line: newLine });
      }
    }
    setPlans(await getAll("productionPlan"));
    setSelectedRows(new Set());
  };

  const exportCsv = () => {
    const lines = ["shift,line,wo_count,workload_min,capacity_min,util_pct,hc_actual,nat_min,verdict"];
    groups.forEach((g) => lines.push([g.shift, g.line, g.rows, g.req, g.avail, g.util, g.hc, g.nat, g.verdict].map(csv).join(",")));
    lines.push("");
    lines.push(["shift", "line", "wo", "item", "description", "size", "qty_plan", "smv", "workload_min", "bottleneck_load_min", "eq_unit", "article_ie", "remarks"].map(csv).join(","));
    viewPlans.forEach((p) => lines.push([p.shift, p.line, p.noWo, p.item, p.nama, p.size, p.qty, p.smv, p.required, p.bnLoad, p.eq, p.artikel || "UNMAPPED", p.ket].map(csv).join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `CapacityFeasibility_${bp}_${date || "all"}.csv`;
    a.click();
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const summaryData = groups.map((g) => ({ Shift: g.shift, Line: g.line, "Jml WO": g.rows, "Workload (min)": g.req, "Kapasitas (min)": g.avail, "HC Aktual": g.hc, "NAT (min)": g.nat, "Utilisasi (%)": g.util, Kelayakan: g.verdict }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryData), "Analisis");
    const detailData = viewPlans.map((p) => ({ Shift: p.shift, Line: p.line, "No WO": p.noWo, Item: p.item, Deskripsi: p.nama, Size: p.size, Qty: p.qty, SMV: p.smv, Workload: p.required, "Bottleneck Load": p.bnLoad, "EQ Unit": p.eq, Artikel: p.artikel, Keterangan: p.ket }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailData), "Detail WO");
    XLSX.writeFile(wb, `PlanValidator_${bp}_${date}.xlsx`);
  };

  const vBadge = (v) => ({
    "FEASIBLE": "bg-green-100 text-green-700", "MARGINAL": "bg-yellow-100 text-yellow-700",
    "OVER CAPACITY": "bg-red-100 text-red-700", "UNCONFIGURED": "bg-slate-200 text-slate-500",
  }[v] || "bg-slate-100 text-slate-600");

  const maxUtil = Math.max(...groups.map((g) => g.util), 100);

  return (
    <div>
      <h2 className="text-xl font-bold text-slate-800 mb-1">Plan Validator v2 — Capacity & Feasibility Check</h2>
      <p className="text-sm text-slate-500 mb-4">Bottleneck Load & EQ Unit dihitung otomatis dari SMV Database (IE). PPC tidak perlu input cycle time.</p>

      {/* TAB NAVIGATION */}
      <div className="flex gap-2 mb-4 border-b border-slate-200">
        <button onClick={() => setTab("input")} className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "input" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600"}`}>Input WO</button>
        <button onClick={() => setTab("analysis")} className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "analysis" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600"}`}>Analisis Kapasitas</button>
        <button onClick={() => setTab("history")} className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "history" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600"}`}>Riwayat WO ({viewPlans.length})</button>
      </div>

      {/* SHARED HEADER */}
      <div className="bg-white rounded-xl p-4 mb-4 flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-slate-600">Tanggal Produksi
          <input type="date" className={inp} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Branch Plant
          <select className={inp} value={bp} onChange={(e) => setBp(e.target.value)}>
            <option value="">— Pilih Branch Plant —</option>
            {branchPlantOptions.map((bpName) => <option key={bpName} value={bpName}>{bpName}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Shift
          <select className={inp} value={shift} onChange={(e) => setShift(e.target.value)}>
            {shiftOptions.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Line Produksi
          <select className={inp} value={line} onChange={(e) => setLine(e.target.value)}>
            <option value="">— Pilih Line —</option>
            {lineOptions.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
      </div>

      {/* ==================== TAB 1: INPUT WO ==================== */}
      {tab === "input" && (
        <div className="space-y-4">
          {/* MODE TOGGLE */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Mode Input</h3>
            <div className="flex gap-2 mb-4">
              <button onClick={() => setInputMode("row")} className={`px-4 py-2 rounded text-sm font-semibold ${inputMode === "row" ? "bg-amber-500 text-slate-900" : "bg-slate-100 text-slate-600"}`}>Row-by-Row</button>
              <button onClick={() => setInputMode("paste")} className={`px-4 py-2 rounded text-sm font-semibold ${inputMode === "paste" ? "bg-amber-500 text-slate-900" : "bg-slate-100 text-slate-600"}`}>⌨️ Bulk Paste</button>
              <button onClick={() => setInputMode("import")} className={`px-4 py-2 rounded text-sm font-semibold ${inputMode === "import" ? "bg-amber-500 text-slate-900" : "bg-slate-100 text-slate-600"}`}>Import File</button>
            </div>

            {/* ROW MODE */}
            {inputMode === "row" && (
              <div>
                <div className="flex gap-2 mb-3">
                  <button onClick={addRow} className="bg-green-500 hover:bg-green-600 text-white rounded px-3 py-1.5 text-sm font-semibold">Tambah Baris</button>
                  <button onClick={clearRows} className="bg-slate-500 hover:bg-slate-600 text-white rounded px-3 py-1.5 text-sm">Clear</button>
                  <button onClick={commitAllRows} className="bg-amber-500 hover:bg-amber-600 text-white rounded px-3 py-1.5 text-sm font-semibold">Commit Semua ({rows.length})</button>
                </div>
                {rows.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-8">Belum ada row. Klik "Tambah Baris" untuk mulai.</p>
                ) : (
                  <div className="overflow-auto max-h-[50vh] border rounded">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 sticky top-0">
                        <tr>
                          <th className="border px-2 py-1 text-left">#</th>
                          <th className="border px-2 py-1 text-left">Kode Barang *</th>
                          <th className="border px-2 py-1 text-left">Artikel (auto)</th>
                          <th className="border px-2 py-1 text-left">Deskripsi</th>
                          <th className="border px-2 py-1 text-center">Size</th>
                          <th className="border px-2 py-1 text-center">Qty *</th>
                          <th className="border px-2 py-1 text-left">No WO</th>
                          <th className="border px-2 py-1 text-left">Shift</th>
                          <th className="border px-2 py-1 text-left">Line</th>
                          <th className="border px-2 py-1 text-left">Ket</th>
                          <th className="border px-2 py-1 text-center">Aksi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={r.id} className="border-t hover:bg-amber-50">
                            <td className="border px-2 py-1">{i + 1}</td>
                            <td className="border px-1 py-1"><input className="w-32 border rounded px-1 py-0.5" value={r.item} onChange={(e) => updateRow(r.id, "item", e.target.value)} placeholder="KME..." /></td>
                            <td className="border px-2 py-1 text-green-700 text-xs">{r.artikel || <span className="text-red-500">⚠️</span>}</td>
                            <td className="border px-1 py-1"><input className="w-32 border rounded px-1 py-0.5" value={r.nama} onChange={(e) => updateRow(r.id, "nama", e.target.value)} /></td>
                            <td className="border px-1 py-1"><input className="w-20 border rounded px-1 py-0.5 text-center" value={r.size} onChange={(e) => updateRow(r.id, "size", e.target.value)} /></td>
                            <td className="border px-1 py-1"><input type="number" className="w-16 border rounded px-1 py-0.5 text-center" value={r.qty} onChange={(e) => updateRow(r.id, "qty", parseFloat(e.target.value) || 0)} /></td>
                            <td className="border px-1 py-1"><input className="w-20 border rounded px-1 py-0.5" value={r.noWo} onChange={(e) => updateRow(r.id, "noWo", e.target.value)} /></td>
                            <td className="border px-1 py-1"><select className="border rounded px-1 py-0.5" value={r.shift} onChange={(e) => updateRow(r.id, "shift", e.target.value)}>{shiftOptions.map((s) => <option key={s}>{s}</option>)}</select></td>
                            <td className="border px-1 py-1"><select className="border rounded px-1 py-0.5" value={r.line} onChange={(e) => updateRow(r.id, "line", e.target.value)}><option value="">—</option>{lineOptions.map((l) => <option key={l}>{l}</option>)}</select></td>
                            <td className="border px-1 py-1"><input className="w-24 border rounded px-1 py-0.5" value={r.ket} onChange={(e) => updateRow(r.id, "ket", e.target.value)} /></td>
                            <td className="border px-1 py-1 text-center">
                              <button onClick={() => duplicateRow(r.id)} className="text-blue-600 mr-1" title="Duplikat">📋</button>
                              <button onClick={() => removeRow(r.id)} className="text-red-600" title="Hapus">✕</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* PASTE MODE */}
            {inputMode === "paste" && (
              <div>
                <div className="bg-purple-50 border border-purple-200 rounded p-3 mb-3">
                  <p className="text-xs text-purple-700 mb-2">Paste dari Excel (tab-separated). Format: <b>Kode Barang [tab] Qty [tab] No WO</b></p>
                  <textarea className={inp} rows={8} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={"KME0021100116425200160\t500\tWO001\nKML0020900113905200160\t300\tWO002"} />
                  <div className="flex gap-2 mt-2">
                    <button onClick={parsePaste} className="bg-purple-500 hover:bg-purple-600 text-white rounded px-3 py-1.5 text-sm font-semibold">Preview ({pastePreview.length} row)</button>
                    <button onClick={commitPaste} className="bg-amber-500 hover:bg-amber-600 text-white rounded px-3 py-1.5 text-sm font-semibold">Commit</button>
                  </div>
                </div>
                {pastePreview.length > 0 && (
                  <div className="overflow-auto max-h-[40vh] border rounded">
                    <table className="w-full text-xs">
                      <thead className="bg-purple-100 sticky top-0">
                        <tr><th className="border px-2 py-1">#</th><th className="border px-2 py-1">Kode</th><th className="border px-2 py-1">Artikel</th><th className="border px-2 py-1">Qty</th><th className="border px-2 py-1">WO</th></tr>
                      </thead>
                      <tbody>
                        {pastePreview.map((r, i) => (
                          <tr key={i} className="border-t">
                            <td className="border px-2 py-1">{i + 1}</td>
                            <td className="border px-2 py-1 font-mono">{r.item}</td>
                            <td className="border px-2 py-1 text-green-700">{r.artikel || <span className="text-red-500">⚠️</span>}</td>
                            <td className="border px-2 py-1 text-center">{r.qty}</td>
                            <td className="border px-2 py-1">{r.noWo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* IMPORT MODE */}
            {inputMode === "import" && (
              <div>
                <div className="bg-blue-50 border border-blue-200 rounded p-4">
                  <h4 className="font-bold text-blue-700 mb-2">Import File (CSV / XLSX)</h4>
                  <p className="text-xs text-blue-600 mb-3">Kolom yang didukung: Kode Barang, Qty, No WO, Shift, Line, Keterangan</p>
                  <div className="flex gap-2">
                    <button onClick={downloadTemplate} className="bg-blue-500 hover:bg-blue-600 text-white rounded px-3 py-1.5 text-sm font-semibold">Download Template Excel</button>
                    <label className="bg-green-500 hover:bg-green-600 text-white rounded px-3 py-1.5 text-sm cursor-pointer font-semibold">
                      Upload File
                      <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={onImport} />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* LIVE PREVIEW */}
          {rows.length > 0 && (
            <div className="bg-white rounded-xl p-4">
              <h3 className="font-bold text-slate-700 mb-3">Live Preview</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total Row</div><div className="text-xl font-bold text-amber-600">{rows.length}</div></div>
                <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total Qty</div><div className="text-xl font-bold text-blue-600">{rows.reduce((s, r) => s + (r.qty || 0), 0).toLocaleString()} pcs</div></div>
                <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Valid</div><div className="text-xl font-bold text-green-600">{rows.filter((r) => r.item && r.qty).length}</div></div>
                <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Invalid</div><div className="text-xl font-bold text-red-600">{rows.filter((r) => !r.item || !r.qty).length}</div></div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: ANALISIS KAPASITAS ==================== */}
      {tab === "analysis" && (
        <div className="space-y-4">
          {/* SUMMARY CARDS */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Ringkasan Kapasitas</h3>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total WO</div><div className="text-xl font-bold text-amber-600">{viewPlans.length}</div></div>
              <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total Qty</div><div className="text-xl font-bold text-blue-600">{viewPlans.reduce((s, p) => s + (p.qty || 0), 0).toLocaleString()} pcs</div></div>
              <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total Workload</div><div className="text-xl font-bold text-purple-600">{fmt1(viewPlans.reduce((s, p) => s + (p.required || 0), 0))} mnt</div></div>
              <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Total Kapasitas</div><div className="text-xl font-bold text-green-600">{fmt1(groups.reduce((s, g) => s + g.avail, 0))} mnt</div></div>
              <div className="border rounded p-3 text-center bg-slate-50"><div className="text-xs text-slate-500">Rata-rata Utilisasi</div><div className={`text-xl font-bold ${groups.length ? (groups.reduce((s, g) => s + g.util, 0) / groups.length > 100 ? "text-red-600" : "text-green-600") : "text-slate-400"}`}>{groups.length ? fmt1(groups.reduce((s, g) => s + g.util, 0) / groups.length) : 0}%</div></div>
            </div>
          </div>

          {/* BAR CHART UTILISASI */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Utilisasi per Line (Bar Chart)</h3>
            {groups.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">Belum ada data untuk ditampilkan.</p>
            ) : (
              <div className="space-y-3">
                {groups.map((g, i) => {
                  const barWidth = Math.min((g.util / maxUtil) * 100, 100);
                  const barColor = g.util > 100 ? "bg-red-500" : g.util >= 85 ? "bg-yellow-500" : "bg-green-500";
                  return (
                    <div key={i} className="flex items-center gap-3">
                      <div className="w-32 text-xs font-semibold truncate">{g.shift} / {g.line}</div>
                      <div className="flex-1 bg-slate-100 rounded-full h-6 relative overflow-hidden">
                        <div className={`${barColor} h-full rounded-full transition-all`} style={{ width: `${barWidth}%` }}></div>
                        <div className="absolute inset-0 flex items-center justify-center text-xs font-bold text-slate-700">{g.util}%</div>
                      </div>
                      <div className="w-24 text-right">
                        <span className={`px-2 py-0.5 rounded text-xs font-bold ${vBadge(g.verdict)}`}>{g.verdict}</span>
                      </div>
                    </div>
                  );
                })}
                <div className="flex gap-4 mt-3 text-xs text-slate-600">
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-green-500 rounded"></span> Feasible (&lt;85%)</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-yellow-500 rounded"></span> Marginal (85-100%)</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-red-500 rounded"></span> Over Capacity (&gt;100%)</span>
                </div>
              </div>
            )}
          </div>

          {/* CAPACITY HEATMAP */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Capacity Heatmap (Line × Shift)</h3>
            {groups.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">Belum ada data.</p>
            ) : (
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="border px-3 py-2 text-left">Line</th>
                      {[...new Set(groups.map((g) => g.shift))].map((s) => <th key={s} className="border px-3 py-2 text-center">{s}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {[...new Set(groups.map((g) => g.line))].map((ln) => (
                      <tr key={ln}>
                        <td className="border px-3 py-2 font-semibold">{ln}</td>
                        {[...new Set(groups.map((g) => g.shift))].map((s) => {
                          const g = groups.find((x) => x.line === ln && x.shift === s);
                          if (!g) return <td key={s} className="border px-3 py-2 text-center text-slate-300">—</td>;
                          const bg = g.util > 100 ? "bg-red-200 text-red-800" : g.util >= 85 ? "bg-yellow-200 text-yellow-800" : "bg-green-200 text-green-800";
                          return <td key={s} className={`border px-3 py-2 text-center font-bold ${bg}`}>{g.util}%</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* SMART RECOMMENDATIONS */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Rekomendasi Sistem</h3>
            {groups.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">Belum ada data untuk dianalisis.</p>
            ) : (
              <div className="space-y-2">
                {groups.filter((g) => g.util > 100).map((g, i) => (
                  <div key={i} className="bg-red-50 border border-red-200 rounded p-3 text-sm">
                    <b>⚠️ {g.shift} / {g.line}</b> overload {fmt1(g.util - 100)}%.
                    <div className="text-xs text-slate-600 mt-1">Saran: Pindahkan beberapa WO ke line lain atau tambah {Math.ceil((g.req - g.avail) / (g.nat || 420))} operator.</div>
                  </div>
                ))}
                {groups.filter((g) => g.util < 50 && g.util > 0).map((g, i) => (
                  <div key={i} className="bg-blue-50 border border-blue-200 rounded p-3 text-sm">
                    <b>ℹ️ {g.shift} / {g.line}</b> underutilized ({g.util}%).
                    <div className="text-xs text-slate-600 mt-1">Saran: Bisa terima tambahan WO atau kurangi operator untuk efisiensi.</div>
                  </div>
                ))}
                {groups.every((g) => g.util >= 50 && g.util <= 100) && (
                  <div className="bg-green-50 border border-green-200 rounded p-3 text-sm">
                    <b>Semua line dalam kapasitas normal.</b> Plan feasible untuk dieksekusi.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* DETAIL TABLE */}
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Detail Analisis per Line</h3>
            {groups.length === 0 ? <p className="text-sm text-slate-500">Belum ada Work Order.</p> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-100"><tr>{["Shift", "Line", "Jml WO", "Workload (min)", "Kapasitas (min)", "HC Aktual", "NAT (min)", "Utilisasi (%)", "Kelayakan"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
                <tbody>
                  {groups.map((g, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-1.5">{g.shift}</td>
                      <td className="px-3 py-1.5 font-semibold">{g.line}</td>
                      <td className="px-3 py-1.5">{g.rows}</td>
                      <td className="px-3 py-1.5">{g.req}</td>
                      <td className="px-3 py-1.5">{g.avail}</td>
                      <td className="px-3 py-1.5"><input type="number" className="w-16 border rounded px-1 py-0.5 text-xs" value={g.hc} onChange={(e) => setHc(g.line, e.target.value)} /></td>
                      <td className="px-3 py-1.5">{g.nat}</td>
                      <td className={`px-3 py-1.5 font-bold ${g.util > 100 ? "text-red-600" : g.util >= 85 ? "text-yellow-600" : "text-green-700"}`}>{g.util}%</td>
                      <td className="px-3 py-1.5"><span className={`px-2 py-0.5 rounded text-xs font-bold ${vBadge(g.verdict)}`}>{g.verdict}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* EXPORT BUTTONS */}
          <div className="flex gap-2">
            <button onClick={exportCsv} className="bg-green-600 hover:bg-green-700 text-white rounded px-4 py-2 text-sm font-semibold">Export CSV</button>
            <button onClick={exportExcel} className="bg-emerald-600 hover:bg-emerald-700 text-white rounded px-4 py-2 text-sm font-semibold">Export Excel</button>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: RIWAYAT WO ==================== */}
      {tab === "history" && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4">
            <div className="flex flex-wrap gap-2 mb-3">
              <input className={inp + " max-w-xs"} placeholder="Search (item/WO/nama)..." value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
              <select className={inp + " w-32"} value={filterShift} onChange={(e) => setFilterShift(e.target.value)}>
                <option value="">Semua Shift</option>
                {shiftOptions.map((s) => <option key={s}>{s}</option>)}
              </select>
              <select className={inp + " w-40"} value={filterLine} onChange={(e) => setFilterLine(e.target.value)}>
                <option value="">Semua Line</option>
                {lineOptions.map((l) => <option key={l}>{l}</option>)}
              </select>
              {selectedRows.size > 0 && (
                <div className="flex gap-1 ml-auto">
                  <button onClick={() => batchAction("changeShift")} className="bg-blue-500 text-white rounded px-3 py-1 text-xs">Ubah Shift</button>
                  <button onClick={() => batchAction("changeLine")} className="bg-purple-500 text-white rounded px-3 py-1 text-xs">Ubah Line</button>
                  <button onClick={() => batchAction("delete")} className="bg-red-500 text-white rounded px-3 py-1 text-xs">Hapus ({selectedRows.size})</button>
                  <button onClick={() => setSelectedRows(new Set())} className="bg-slate-500 text-white rounded px-3 py-1 text-xs">Clear</button>
                </div>
              )}
            </div>

            {viewPlans.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">Belum ada Work Order untuk tanggal ini.</p>
            ) : (
              <div className="overflow-auto max-h-[60vh] border rounded">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>
                      <th className="border px-2 py-2"><input type="checkbox" onChange={(e) => setSelectedRows(e.target.checked ? new Set(viewPlans.map((p) => p.id)) : new Set())} /></th>
                      <th className="border px-2 py-2 text-left">Shift</th>
                      <th className="border px-2 py-2 text-left">Line</th>
                      <th className="border px-2 py-2 text-left">WO</th>
                      <th className="border px-2 py-2 text-left">Item</th>
                      <th className="border px-2 py-2 text-left">Artikel</th>
                      <th className="border px-2 py-2 text-center">Qty</th>
                      <th className="border px-2 py-2 text-center">SMV</th>
                      <th className="border px-2 py-2 text-center">Workload</th>
                      <th className="border px-2 py-2 text-center">BN Load</th>
                      <th className="border px-2 py-2 text-center">EQ</th>
                      <th className="border px-2 py-2 text-left">Ket</th>
                      <th className="border px-2 py-2 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewPlans.map((p) => (
                      <tr key={p.id} className={`border-t ${selectedRows.has(p.id) ? "bg-amber-50" : "hover:bg-slate-50"}`}>
                        <td className="border px-2 py-1.5"><input type="checkbox" checked={selectedRows.has(p.id)} onChange={(e) => { const s = new Set(selectedRows); e.target.checked ? s.add(p.id) : s.delete(p.id); setSelectedRows(s); }} /></td>
                        <td className="border px-2 py-1.5">{p.shift}</td>
                        <td className="border px-2 py-1.5 font-semibold">{p.line}</td>
                        <td className="border px-2 py-1.5 text-slate-500">{p.noWo}</td>
                        <td className="border px-2 py-1.5 font-mono text-xs">{p.item}</td>
                        <td className="border px-2 py-1.5 text-green-700">{p.artikel || <span className="text-red-500">⚠️</span>}</td>
                        <td className="border px-2 py-1.5 text-center">{p.qty}</td>
                        <td className="border px-2 py-1.5 text-center text-amber-600">{p.smv || "—"}</td>
                        <td className="border px-2 py-1.5 text-center">{p.required || "—"}</td>
                        <td className="border px-2 py-1.5 text-center text-blue-700 font-semibold">{p.bnLoad || "—"}</td>
                        <td className="border px-2 py-1.5 text-center text-purple-700 font-semibold">{p.eq || "—"}</td>
                        <td className="border px-2 py-1.5 text-slate-500">{p.ket}</td>
                        <td className="border px-2 py-1.5 text-center">
                          <button onClick={() => duplicatePlan(p)} className="text-blue-600 mr-1" title="Duplikat">📋</button>
                          <button onClick={() => deletePlan(p.id)} className="text-red-600" title="Hapus">✕</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}