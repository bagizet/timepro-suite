import { useEffect, useMemo, useState, Fragment, useCallback, useRef } from "react";
import { getAll, saveDoc, removeDoc, batchUpsert } from "../services/db";
import { SIZES, resolveCode, round3, DEFAULT_BASE_SIZE } from "../utils/calc";
import { usePageState } from "../context/PageStateContext";
import { useNavigate } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import Papa from "papaparse";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const tagOf = (code) => (code || "").slice(0, 2).toUpperCase();
const low = (s) => (s || "").toString().trim().toLowerCase();
const normSize = (s) => (s || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");
const LEVEL_KEYS = ["level_0", "level_1", "level_2", "level_3", "level_4", "level_5"];

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
export default function BomHpp() {
  const navigate = useNavigate();
  const [articles, setArticles] = useState([]);
  const [smv, setSmv] = useState([]);
  const [comps, setComps] = useState([]);
  const [links, setLinks] = useState([]);
  const [maps, setMaps] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [cost, setCost] = useState({ rate: 0, foh: 0 });
  const [loading, setLoading] = useState(true);

  const [kat, setKat] = usePageState("bom.kat", "");
  const [jenis, setJenis] = usePageState("bom.jenis", "");
  const [brand, setBrand] = usePageState("bom.brand", "");
  const [artikel, setArtikel] = usePageState("bom.artikel", "");
  const [size, setSize] = usePageState("bom.size", "200 x 160");

  const [expanded, setExpanded] = useState({});
  const [cCode, setCCode] = useState("");
  const [cName, setCName] = useState("");
  const [cMulti, setCMulti] = useState(false);
  const [bomPreview, setBomPreview] = useState(null);
  const [bomBusy, setBomBusy] = useState(false);
  const [pruneOnImport, setPruneOnImport] = useState(false);
  const [bomSearch, setBomSearch] = useState("");
  const [compEdit, setCompEdit] = useState(null);
  const [moveState, setMoveState] = useState(null);

  const [treeEditArtikel, setTreeEditArtikel] = useState("");
  const [treeEditL0, setTreeEditL0] = useState("");
  const [pendingLinks, setPendingLinks] = useState([]);
  const [addChildModal, setAddChildModal] = useState(null);
  const [treeEditSearch, setTreeEditSearch] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [arts, smvData, compsData, linksData, mapsData, wcsData, settingsData] = await Promise.all([
        getAll("articles"), getAll("smv"), getAll("components"), getAll("bomLinks"),
        getAll("elemMap"), getAll("workcenters"), getAll("settings"),
      ]);
      setArticles(arts); setSmv(smvData); setComps(compsData); setLinks(linksData);
      setMaps(mapsData); setWcs(wcsData.filter((w) => w.active));
      const st = settingsData.find((s) => s.id === "cost");
      if (st) setCost({ rate: st.rate || 0, foh: st.foh || 0 });
    } catch (e) { console.error("Load error:", e); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  useEffect(() => { setBomSearch(""); setExpanded({}); }, [artikel, jenis, brand, size]);

  const jenisOpts = [...new Set(articles.filter((a) => a.kategori === kat).map((a) => a.jenisProduk))];
  const brandOpts = [...new Set(articles.filter((a) => a.jenisProduk === jenis).map((a) => a.brand))];
  const articleObj = articles.find((a) => a.namaArtikel === artikel && a.jenisProduk === jenis && a.brand === brand);
  const globalCode = articleObj?.globalCode || "";

  const jobElements = useMemo(() => {
    const f = smv.filter((r) =>
      low(r.jenisProduk) === low(jenis) && low(r.brand) === low(brand) && low(r.artikel) === low(artikel) &&
      (normSize(r.size) === normSize(size) || r.size === "SEMUA")
    );
    if (f.length === 0 && normSize(size) !== normSize(DEFAULT_BASE_SIZE)) {
      return smv.filter((r) =>
        low(r.jenisProduk) === low(jenis) && low(r.brand) === low(brand) && low(r.artikel) === low(artikel) &&
        (normSize(r.size) === normSize(DEFAULT_BASE_SIZE) || r.size === "SEMUA")
      ).sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
    }
    return f.sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
  }, [smv, jenis, brand, artikel, size]);

  const mapOf = useMemo(() => {
    const m = {};
    maps.filter((x) => low(x.jenisProduk) === low(jenis) && low(x.brand) === low(brand) && low(x.artikel) === low(artikel))
      .forEach((x) => { m[x.element] = x.producesCode; });
    return m;
  }, [maps, jenis, brand, artikel]);

  const childMap = useMemo(() => {
    const m = {};
    links.forEach((l) => { (m[l.parent] = m[l.parent] || []).push(l.child); });
    return m;
  }, [links]);

  const parentMap = useMemo(() => {
    const m = {};
    links.forEach((l) => { m[l.child] = l.parent; });
    return m;
  }, [links]);

  const parentsOf = useMemo(() => {
    const m = {};
    links.forEach((l) => { (m[l.child] = m[l.child] || []).push(l.parent); });
    return m;
  }, [links]);

  const levelOf = useMemo(() => {
    const memo = {};
    const calc = (code, depth) => {
      if (memo[code] !== undefined) return memo[code];
      if (depth > 12) return 0;
      const p = parentMap[code];
      const v = !p ? 0 : 1 + calc(p, depth + 1);
      memo[code] = v;
      return v;
    };
    return (code) => calc(code, 0);
  }, [parentMap]);

  const subtreeOf = useCallback((root) => {
    const out = new Set(); const stack = [root]; let g = 0;
    while (stack.length && g < 2000) { const c = stack.pop(); g++; if (out.has(c)) continue; out.add(c); (childMap[c] || []).forEach((ch) => stack.push(ch)); }
    return out;
  }, [childMap]);

  const compById = useMemo(() => new Map(comps.map((c) => [c.id, c])), [comps]);
  const allRoots = useMemo(() => {
    const r = comps.filter((c) => !parentMap[c.id]).map((c) => c.id);
    if (globalCode && !r.some((x) => x.startsWith(globalCode))) r.unshift(globalCode);
    return r;
  }, [comps, parentMap, globalCode]);

  const roots = useMemo(() => (globalCode ? allRoots.filter((r) => r.startsWith(globalCode)) : allRoots), [allRoots, globalCode]);

  const flat = useMemo(() => {
    if (loading || !comps.length) return [];
    const out = [];
    const walk = (code, level, path) => {
      if (path.has(code) || level > 10) return;
      const c = compById.get(code);
      if (c) out.push({ code, level, name: c.name || code, multi: c.isMultisize });
      (childMap[code] || []).forEach((ch) => walk(ch, level + 1, new Set([...path, code])));
    };
    roots.forEach((r) => walk(r, 0, new Set()));
    return out;
  }, [comps, compById, childMap, roots, loading]);

  const filteredFlat = useMemo(() => {
    if (!bomSearch.trim()) return flat;
    const q = bomSearch.toLowerCase().trim();
    const matchingCodes = new Set(
      flat.filter(f => f.code.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)).map(f => f.code)
    );
    const visibleCodes = new Set();
    flat.forEach(f => {
      if (matchingCodes.has(f.code)) {
        let curr = f.code;
        while (curr) { visibleCodes.add(curr); curr = parentMap[curr] || null; }
      }
    });
    return flat.filter(f => visibleCodes.has(f.code));
  }, [flat, bomSearch, parentMap]);

  const treeEditArticleObj = useMemo(() => articles.find((a) => a.namaArtikel === treeEditArtikel), [articles, treeEditArtikel]);
  const treeEditGlobalCode = treeEditArticleObj?.globalCode || "";
  const treeEditRoots = useMemo(() => {
    if (!treeEditGlobalCode) return [];
    return comps.filter((c) => c.id.startsWith(treeEditGlobalCode) && !parentMap[c.id]).map((c) => c.id);
  }, [comps, parentMap, treeEditGlobalCode]);

  const treeEditFlat = useMemo(() => {
    if (!treeEditGlobalCode || !comps.length) return [];
    const out = [];
    const walk = (code, level, path) => {
      if (path.has(code) || level > 10) return;
      const c = compById.get(code);
      if (c) out.push({ code, level, name: c.name || code, multi: c.isMultisize });
      (childMap[code] || []).forEach((ch) => walk(ch, level + 1, new Set([...path, code])));
    };
    treeEditRoots.forEach((r) => walk(r, 0, new Set()));
    return out;
  }, [comps, compById, childMap, treeEditRoots, treeEditGlobalCode]);

  const treeEditFiltered = useMemo(() => {
    if (!treeEditSearch.trim()) return treeEditFlat;
    const q = treeEditSearch.toLowerCase().trim();
    return treeEditFlat.filter((f) => f.code.toLowerCase().includes(q) || f.name.toLowerCase().includes(q));
  }, [treeEditFlat, treeEditSearch]);

  const mapAll = useMemo(() => {
    const m = {};
    maps.forEach((x) => {
      const k = `${x.jenisProduk}|${x.brand}|${x.artikel}`;
      (m[k] = m[k] || {})[x.element] = x.producesCode;
    });
    return m;
  }, [maps]);

  const laborAll = useMemo(() => {
    const m = {};
    smv.forEach((r) => {
      const k = `${r.jenisProduk}|${r.brand}|${r.artikel}`;
      const code = mapAll[k]?.[r.element];
      if (!code) return;
      if (!(normSize(r.size) === normSize(size) || r.size === "SEMUA")) return;
      const key = `${k}|${code}`;
      m[key] = round3((m[key] || 0) + (r.smv || 0));
    });
    return m;
  }, [smv, mapAll, size]);

  const upChains = useCallback((code) => {
    const chains = [];
    const walk = (curr, below, depth) => {
      if (depth > 12 || chains.length > 7) return;
      const nb = [curr, ...below];
      const ps = parentsOf[curr] || [];
      if (!ps.length) { chains.push(nb); return; }
      ps.forEach((p) => walk(p, nb, depth + 1));
    };
    walk(code, [], 0);
    return chains;
  }, [parentsOf]);

  const traceResults = useMemo(() => {
    const q = bomSearch.trim().toLowerCase();
    if (!q) return [];
    const matched = comps.filter((c) => c.id.toLowerCase().includes(q) || (c.name || "").toLowerCase().includes(q));
    const out = [];
    matched.forEach((m) => {
      upChains(m.id).forEach((chain) => {
        const root = chain[0];
        const art = articles.find((a) => a.globalCode && root.startsWith(a.globalCode)) || null;
        const artKey = art ? `${art.jenisProduk}|${art.brand}|${art.namaArtikel}` : "";
        out.push({
          root, article: art, code: m.id, level: chain.length - 1, chain,
          labor: laborAll[`${artKey}|${m.id}`] || 0,
        });
      });
    });
    const uniq = {};
    out.forEach((o) => { uniq[`${o.root}|${o.code}`] = o; });
    return Object.values(uniq).sort((a, b) =>
      (a.article?.namaArtikel || "zzz").localeCompare(b.article?.namaArtikel || "zzz") || a.level - b.level);
  }, [bomSearch, comps, articles, upChains, laborAll]);

  const openTrace = (t) => {
    if (t.article) {
      setKat(t.article.kategori); setJenis(t.article.jenisProduk); setBrand(t.article.brand); setArtikel(t.article.namaArtikel);
    }
    const ex = { ...expanded };
    t.chain.forEach((c) => { ex[c] = true; });
    setExpanded(ex);
  };

  const dupTags = useMemo(() => {
    const m = {};
    flat.forEach((f) => { const t = tagOf(f.code); (m[t] = m[t] || []).push(f); });
    return Object.entries(m).filter(([, arr]) => arr.length > 1);
  }, [flat]);

  const unmapped = jobElements.filter((e) => !mapOf[e.element]);
  const laborMin = (code) => jobElements.filter((e) => mapOf[e.element] === code).reduce((s, e) => s + (e.smv || 0), 0);

  const wcBreakdown = (code) => {
    const m = {};
    jobElements.filter((e) => mapOf[e.element] === code).forEach((e) => {
      const k = e.wcId || "";
      if (!m[k]) m[k] = { wc: wcs.find((w) => w.id === k), min: 0 };
      m[k].min = round3(m[k].min + (e.smv || 0));
    });
    return Object.values(m).sort((a, b) => (a.wc?.name || "").localeCompare(b.wc?.name || ""));
  };

  const costOfWc = (b) => {
    const rate = Number(b.wc?.rate) || Number(cost.rate) || 0;
    const foh = Number(b.wc?.foh) || Number(cost.foh) || 0;
    return { rate, foh, cost: Math.round(b.min * rate * (1 + foh / 100)) };
  };

  const priceMemo = useRef({});
  priceMemo.current = {}; // hitung ulang tiap render agar rate/FOH selalu terbaru
  const priceOf = useCallback((code, depth = 0, visited = new Set()) => {
    if (visited.has(code)) return 0;
    if (priceMemo.current[code] !== undefined) return priceMemo.current[code];
    if (depth > 10) return 0;
    visited.add(code);
    const own = wcBreakdown(code).reduce((s, b) => s + costOfWc(b).cost, 0);
    const v = own + (childMap[code] || []).reduce((s, ch) => s + priceOf(ch, depth + 1, visited), 0);
    priceMemo.current[code] = v;
    return v;
  }, [childMap, wcBreakdown, costOfWc]);

  const existing = comps.find((c) => c.id === cCode.trim().toUpperCase());
  const addComp = async () => {
    const code = cCode.trim().toUpperCase();
    if (!code) return alert("Kode wajib!");
    try {
      await saveDoc("components", code, { baseCode: code, name: cName || code, isMultisize: cMulti });
      setCCode(""); setCName(""); setCMulti(false);
      await load();
    } catch (e) { alert("Gagal menyimpan komponen: " + e.message); }
  };

  const addToPending = (childCode) => {
    if (!addChildModal) return;
    const parent = addChildModal.parentCode;
    if (childCode === parent) return alert("Tidak bisa: anak tidak boleh sama dengan induk.");
    if (subtreeOf(childCode).has(parent)) return alert("Tidak bisa: akan membentuk lingkaran.");
    if (pendingLinks.some((p) => p.parent === parent && p.child === childCode)) return alert("Link ini sudah ada di antrian.");
    setPendingLinks([...pendingLinks, { parent, child: childCode }]);
    setAddChildModal(null);
  };

  const removeFromPending = (idx) => setPendingLinks(pendingLinks.filter((_, i) => i !== idx));

  const savePendingLinks = async () => {
    if (!pendingLinks.length) return alert("Antrian kosong.");
    if (!window.confirm(`Simpan ${pendingLinks.length} link baru?`)) return;
    try {
      for (const link of pendingLinks) {
        await saveDoc("bomLinks", `${link.parent}__${link.child}`, { parent: link.parent, child: link.child, qty: 1 });
      }
      setPendingLinks([]);
      await load();
      alert("Semua link tersimpan!");
    } catch (e) { alert("Gagal menyimpan: " + e.message); }
  };

  const clearPending = () => {
    if (!pendingLinks.length) return;
    if (window.confirm("Kosongkan antrian?")) setPendingLinks([]);
  };

  const onTreeEditArtikelChange = (nama) => {
    setTreeEditArtikel(nama);
    const art = articles.find((a) => a.namaArtikel === nama);
    if (art?.globalCode) setTreeEditL0(art.globalCode);
    else setTreeEditL0("");
  };

  const saveCompEdit = async () => {
    if (!compEdit?.name?.trim()) return alert("Nama wajib!");
    try {
      await saveDoc("components", compEdit.id, { baseCode: compEdit.id, name: compEdit.name.trim(), isMultisize: !!compEdit.multi });
      setCompEdit(null);
      await load();
    } catch (e) { alert("Gagal menyimpan: " + e.message); }
  };

  const deleteComp = async (code) => {
    const kids = childMap[code] || [];
    const msg = `Hapus komponen ${code}?` + (kids.length ? `\n️ ${kids.length} anaknya akan kehilangan induk (jadi root terpisah).` : "");
    if (!window.confirm(msg)) return;
    const toDel = links.filter((l) => l.parent === code || l.child === code);
    for (const l of toDel) await removeDoc("bomLinks", `${l.parent}__${l.child}`);
    await removeDoc("components", code);
    await load();
  };

  const detachLink = async (code) => {
    const p = parentMap[code];
    if (!p) return alert("Komponen ini sudah root (tidak punya induk).");
    if (!window.confirm(`Lepaskan ${code} dari induk ${p}? (komponen tetap ada, jadi root terpisah)`)) return;
    await removeDoc("bomLinks", `${p}__${code}`);
    await load();
  };

  const saveMove = async () => {
    const { code, newParent } = moveState;
    if (!newParent) return alert("Pilih induk baru!");
    if (newParent === code) return alert("Induk baru tidak boleh diri sendiri.");
    if (subtreeOf(code).has(newParent)) return alert("Tidak bisa: induk baru berada di bawah komponen ini (membuat lingkaran).");
    const old = links.find((l) => l.child === code);
    if (old) await removeDoc("bomLinks", `${old.parent}__${old.child}`);
    await saveDoc("bomLinks", `${newParent}__${code}`, { parent: newParent, child: code, qty: 1 });
    setMoveState(null);
    await load();
  };

  const downloadBomExcel = () => {
    const targetRoots = treeEditRoots.length ? treeEditRoots : roots;
    if (!targetRoots.length) return alert("Tidak ada root BOM untuk diekspor.");
    const paths = [];
    const walk = (code, path, visited) => {
      if (visited.has(code) || path.length >= 6) return;
      const c = compById.get(code);
      const val = c?.isMultisize ? `${code}*` : code;
      const currentPath = [...path, val];
      const children = childMap[code] || [];
      if (children.length === 0) { while (currentPath.length < 6) currentPath.push(""); paths.push(currentPath); }
      else children.forEach((ch) => walk(ch, currentPath, new Set([...visited, code])));
    };
    targetRoots.forEach((r) => walk(r, [], new Set()));
    const ws = XLSX.utils.aoa_to_sheet([["level_0", "level_1", "level_2", "level_3", "level_4", "level_5"], ...paths]);
    ws["!cols"] = Array(6).fill({ wch: 22 });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "BOM Export");
    const artLabel = treeEditArtikel || artikel || "semua";
    XLSX.writeFile(wb, `bom_export_${artLabel}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const normalizeLevelRows = (dataRows) => {
    const carry = ["", "", "", "", "", ""];
    const starBy = {};
    let inherited = 0;
    const valid = []; const rejected = [];
    dataRows.forEach((r, idx) => {
      const line = idx + 2;
      const raw = LEVEL_KEYS.map((k) => String(r[k] ?? "").trim());
      let d = -1;
      for (let i = 5; i >= 0; i--) if (raw[i]) { d = i; break; }
      if (d === -1) return;
      const reasons = [];
      const resolved = ["", "", "", "", "", ""];
      for (let i = 0; i <= d; i++) {
        if (raw[i]) resolved[i] = raw[i];
        else if (carry[i]) { resolved[i] = carry[i]; inherited++; }
        else reasons.push(`level_${i} kosong tanpa induk di atas (rantai lompat)`);
      }
      for (let i = 0; i <= d; i++) {
        const v = resolved[i];
        if (!v) continue;
        const multi = v.endsWith("*");
        const base = (multi ? v.slice(0, -1) : v).trim().toUpperCase();
        if (!/^[A-Z0-9]{6,}$/.test(base)) reasons.push(`kode format aneh: ${v}`);
        if (starBy[base] === undefined) starBy[base] = multi;
        else if (starBy[base] !== multi) reasons.push(`kode ${base} sekali pakai * sekali tidak (multisize tidak konsisten)`);
      }
      const l0 = resolved[0] ? (resolved[0].endsWith("*") ? resolved[0].slice(0, -1) : resolved[0]).toUpperCase() : "";
      if (!l0) reasons.push("level_0 tidak bisa ditentukan");
      else if (!articles.some((a) => a.globalCode && l0.startsWith(a.globalCode)))
        reasons.push(`level_0 ${l0} tidak cocok dengan globalCode artikel mana pun`);
      for (let i = 0; i <= d; i++) carry[i] = resolved[i];
      for (let j = d + 1; j <= 5; j++) carry[j] = "";
      if (reasons.length) rejected.push({ line, reasons, raw });
      else valid.push({ line, cells: resolved.slice(0, d + 1).filter(Boolean) });
    });
    return { valid, rejected, inherited };
  };

  const rowsFromSheet = (wb) => {
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
    const rawHeaders = (grid[0] || []).map((h) => String(h || "").trim());
    return grid.slice(1).map((row) => {
      const obj = {};
      rawHeaders.forEach((h, i) => {
        let k = h.toLowerCase().replace(/\s+/g, "_");
        const m = k.match(/^level[_-]?([0-5])$/);
        if (m) k = `level_${m[1]}`;
        obj[k] = row[i] ?? "";
      });
      return obj;
    });
  };

  const openBomPreview = (dataRows) => {
    const res = normalizeLevelRows(dataRows);
    setBomPreview(res);
    if (res.rejected.length) alert(`QA menahan ${res.rejected.length} baris yang aneh.\n✅ ${res.valid.length} baris bersih siap diimport.`);
  };

  const onBomFile = (e) => {
    const f = e.target.files[0]; if (!f) return;
    setBomPreview(null);
    const ext = f.name.split(".").pop().toLowerCase();
    if (ext === "csv") {
      Papa.parse(f, { header: true, skipEmptyLines: true, complete: (res) => openBomPreview(res.data) });
    } else if (ext === "xlsx" || ext === "xls") {
      const reader = new FileReader();
      reader.onload = (ev) => openBomPreview(rowsFromSheet(XLSX.read(new Uint8Array(ev.target.result), { type: "array" })));
      reader.readAsArrayBuffer(f);
    } else {
      alert("Format tidak didukung. Gunakan .xlsx, .xls, atau .csv");
    }
    e.target.value = "";
  };

  const downloadRejectedBom = () => {
    if (!bomPreview || !bomPreview.rejected.length) return;
    const ws = XLSX.utils.aoa_to_sheet([
      [...LEVEL_KEYS, "alasan_ditolak"],
      ...bomPreview.rejected.map((x) => [...LEVEL_KEYS.map((k) => x.raw[k] ?? ""), x.reasons.join(" | ")]),
    ]);
    ws["!cols"] = LEVEL_KEYS.map(() => ({ wch: 22 })).concat([{ wch: 60 }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Ditolak");
    XLSX.writeFile(wb, `bom_ditolak_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const doBomImport = async () => {
    if (!bomPreview || !bomPreview.valid.length) return;
    setBomBusy(true);
    try {
      const clean = (raw) => {
        const multi = raw.endsWith("*");
        return { base: (multi ? raw.slice(0, -1) : raw).trim().toUpperCase(), multi };
      };
      const compSet = new Set(comps.map((c) => c.id));
      const newComps = []; const newLinks = [];
      bomPreview.valid.forEach((r) => {
        r.cells.forEach((raw, i) => {
          const { base, multi } = clean(raw);
          if (!base) return;
          if (!compSet.has(base)) { compSet.add(base); newComps.push({ docId: base, baseCode: base, name: base, isMultisize: multi }); }
          if (i > 0) {
            const p = clean(r.cells[i - 1]).base;
            if (p) newLinks.push({ docId: `${p}__${base}`, parent: p, child: base, qty: 1 });
          }
        });
      });
      let pruned = 0;
      if (pruneOnImport) {
        const fileRoots = [...new Set(bomPreview.valid.map((r) => clean(r.cells[0]).base))];
        const oldLinks = new Set();
        const walk = (c, guard) => {
          if (guard.has(c)) return;
          guard.add(c);
          (childMap[c] || []).forEach((ch) => { oldLinks.add(`${c}__${ch}`); walk(ch, guard); });
        };
        fileRoots.forEach((r) => walk(r, new Set()));
        const keep = new Set(newLinks.map((l) => l.docId));
        for (const lk of oldLinks) if (!keep.has(lk)) { await removeDoc("bomLinks", lk); pruned++; }
      }
      await batchUpsert("components", newComps, "docId");
      await batchUpsert("bomLinks", newLinks, "docId");
      await load();
      setBomBusy(false); setBomPreview(null);
      alert(`Import BOM selesai: ${newComps.length} komponen baru, ${newLinks.length} link baru.` + (pruneOnImport ? `\n🧹 ${pruned} link lama yang keliru dihapus.` : ""));
    } catch (e) {
      setBomBusy(false);
      alert("Gagal import BOM: " + e.message);
    }
  };

  const exportCsv = () => {
    const lines = ["level,kode_resolve,nama,work_center,menit,rate,foh_pct,biaya,harga_transfer"];
    flat.forEach((f) => {
      lines.push([f.level, resolveCode(f.code, size, f.multi), f.name, "TOTAL", round3(laborMin(f.code)), "", "", "", Math.round(priceOf(f.code))].map(csv).join(","));
      wcBreakdown(f.code).forEach((b) => {
        const c = costOfWc(b);
        lines.push([f.level, resolveCode(f.code, size, f.multi), f.name, b.wc?.name || "(tanpa WC)", b.min, c.rate, c.foh, c.cost, ""].map(csv).join(","));
      });
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `HPP_${artikel || "job"}_${size}.csv`;
    a.click();
  };

  const exportSummary = () => {
    const combos = {};
    jobElements.forEach((r) => {
      const comp = mapOf[r.element];
      if (!comp) return;
      const wc = wcs.find((w) => w.id === r.wcId) || {};
      const key = `${comp}|${r.wcId || "-"}`;
      if (!combos[key]) combos[key] = { comp, wc, sizes: {} };
      (r.size === "SEMUA" ? SIZES : [r.size]).forEach((s) => { combos[key].sizes[s] = round3((combos[key].sizes[s] || 0) + (r.smv || 0)); });
    });
    const lines = ["AREA,PART COMPONENT,BP,WORK CENTER," + SIZES.join(",")];
    Object.values(combos).sort((a, b) => (a.wc.area || "").localeCompare(b.wc.area || "") || a.comp.localeCompare(b.comp)).forEach((c) => {
      lines.push([c.wc.area || "-", (c.comp.match(/^[A-Z]+/) || [""])[0], c.wc.branchPlant || "-", c.wc.name || "(belum di-set)", SIZES.map((s) => c.sizes[s] ?? 0).join(",")].map(csv).join(","));
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `SummaryCycleTimeWC_${artikel || "job"}.csv`;
    a.click();
  };

  const exportPdfPack = () => {
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(16);
    doc.text("TIMEPRO APP - HPP & Cycle Time Report", 14, 15);
    doc.setFontSize(10);
    doc.text(`Artikel: ${artikel} | Size: ${size} | Date: ${new Date().toLocaleDateString("id-ID")}`, 14, 22);
    doc.text(`Rate: ${Number(cost.rate).toLocaleString("id-ID")} Rp/mnt | FOH: ${cost.foh}%`, 14, 28);
    autoTable(doc, {
      startY: 35,
      head: [["Level", "Kode", "Nama", "Labor (mnt)", "Harga (Rp)"]],
      body: flat.map((f) => [`L${f.level}`, resolveCode(f.code, size, f.multi), f.name, round3(laborMin(f.code)), Math.round(priceOf(f.code)).toLocaleString("id-ID")]),
      theme: "grid", headStyles: { fillColor: [245, 158, 11] },
    });
    doc.save(`HPP_Pack_${artikel}_${size}.pdf`);
  };

  const handleSaveCost = async () => {
    try {
      await saveDoc("settings", "cost", { rate: Number(cost.rate) || 0, foh: Number(cost.foh) || 0 });
      alert("Rate & FOH global tersimpan");
    } catch (e) { alert("Gagal menyimpan: " + e.message); }
  };

  if (loading) {
    return (
      <div>
        <PageHeader icon="🧮" title="BOM & HPP (Labor per Work Center)" />
        <div className="bg-white rounded-xl p-8 text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500 mx-auto"></div>
          <p className="mt-4 text-slate-500">Memuat data BOM...</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader icon="🧮" title="BOM & HPP (Labor per Work Center)" />
      <div className="bg-white rounded-xl p-4 mb-4 grid grid-cols-2 md:grid-cols-7 gap-2">
        <select className={inp} value={kat} onChange={(e) => { setKat(e.target.value); setJenis(""); setBrand(""); setArtikel(""); }}>
          <option value="">Kategori</option>{[...new Set(articles.map((a) => a.kategori))].map((k) => <option key={k}>{k}</option>)}
        </select>
        <select className={inp} value={jenis} onChange={(e) => { setJenis(e.target.value); setBrand(""); setArtikel(""); }}>
          <option value="">Jenis Produk</option>{jenisOpts.map((k) => <option key={k}>{k}</option>)}
        </select>
        <select className={inp} value={brand} onChange={(e) => { setBrand(e.target.value); setArtikel(""); }}>
          <option value="">Brand</option>{brandOpts.map((k) => <option key={k}>{k}</option>)}
        </select>
        <select className={inp} value={artikel} onChange={(e) => setArtikel(e.target.value)}>
          <option value="">Artikel</option>{articles.filter((a) => a.jenisProduk === jenis && a.brand === brand).map((a) => <option key={a.id}>{a.namaArtikel}</option>)}
        </select>
        <select className={inp} value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select>
        <label className="text-xs font-semibold text-slate-600">Rate Global (Rp/mnt)
          <input type="number" className={inp} value={cost.rate} onChange={(e) => setCost({ ...cost, rate: e.target.value })} />
        </label>
        <label className="text-xs font-semibold text-slate-600">FOH Global (%)
          <input type="number" className={inp} value={cost.foh} onChange={(e) => setCost({ ...cost, foh: e.target.value })} />
        </label>
        <button onClick={handleSaveCost} className="md:col-span-7 bg-slate-800 text-white rounded py-1.5 text-sm">Simpan Rate & FOH Global</button>
      </div>

      <div className="bg-white rounded-xl p-4 mb-4">
        <h3 className="font-bold text-slate-700 mb-3">Tree Editor BOM (per Artikel)</h3>
        <div className="flex flex-wrap items-center gap-2 mb-4 pb-3 border-b border-slate-200">
          <label className="text-xs font-semibold text-slate-600">Artikel:
            <select className={inp} value={treeEditArtikel} onChange={(e) => onTreeEditArtikelChange(e.target.value)}>
              <option value="">— pilih artikel —</option>
              {articles.filter((a) => a.globalCode).map((a) => <option key={a.id} value={a.namaArtikel}>{a.namaArtikel}</option>)}
            </select>
          </label>
          {treeEditL0 && <span className="text-xs text-slate-500">→ L0: <b className="font-mono">{treeEditL0}</b> (auto-fill)</span>}
        </div>

        {treeEditArtikel && treeEditL0 ? (
          <div className="mb-4">
            <div className="relative mb-3">
              <input
                className={inp + " pr-10"}
                placeholder=" Cari komponen di tree..."
                value={treeEditSearch}
                onChange={(e) => setTreeEditSearch(e.target.value)}
              />
              {treeEditSearch && (
                <button onClick={() => setTreeEditSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 px-2">✕</button>
              )}
            </div>
            <div className="border rounded p-3 max-h-[40vh] overflow-auto">
              {treeEditFiltered.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-4">Belum ada komponen di tree artikel ini. Tambah lewat atau Import BOM.</p>
              ) : treeEditFiltered.map((f) => (
                <div key={f.code} className="flex items-center gap-2 py-1 border-b last:border-0" style={{ paddingLeft: 12 + f.level * 24 }}>
                  <span className="text-xs text-slate-500 w-16">L{f.level}</span>
                  <span className="font-mono text-sm flex-1">{f.code}</span>
                  <span className="text-xs text-slate-500">{f.name}</span>
                  <button
                    title="Tambah anak di bawah ini"
                    className="text-green-600 hover:text-green-700 text-sm font-bold"
                    onClick={() => setAddChildModal({ parentCode: f.code, parentLevel: f.level })}
                  >
                    Tambah Anak
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-500 text-center py-6">Pilih artikel untuk melihat tree BOM.</p>
        )}

        {pendingLinks.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 mb-3">
            <h4 className="font-bold text-amber-700 text-sm mb-2">Pending Changes ({pendingLinks.length}):</h4>
            <div className="space-y-1 mb-3">
              {pendingLinks.map((link, idx) => (
                <div key={idx} className="flex items-center gap-2 text-xs">
                  <span className="text-green-600 font-bold">•</span>
                  <span className="font-mono">{link.child}</span>
                  <span className="text-slate-500">→ anak dari</span>
                  <span className="font-mono">{link.parent}</span>
                  <button onClick={() => removeFromPending(idx)} className="text-red-600 hover:text-red-700 ml-auto">🗑️</button>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={savePendingLinks} className="bg-amber-500 hover:bg-amber-600 text-slate-900 rounded px-4 py-1.5 text-sm font-bold">Simpan Semua Perubahan</button>
              <button onClick={clearPending} className="border rounded px-4 py-1.5 text-sm">Batal</button>
            </div>
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-slate-200">
          <h4 className="text-xs font-bold text-slate-600 mb-2">Daftarkan Komponen Baru (bila kode belum ada di master)</h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
            <label className="text-xs font-semibold text-slate-600">Kode
              <input className={inp + " font-mono"} value={cCode} onChange={(e) => { const v = e.target.value.toUpperCase(); setCCode(v); const ex = comps.find((c) => c.id === v.trim()); if (ex) { setCName(ex.name); setCMulti(ex.isMultisize); } }} placeholder="CME001680011563S" />
            </label>
            <label className="text-xs font-semibold text-slate-600">Nama
              <input className={inp} value={cName} disabled={!!existing} onChange={(e) => setCName(e.target.value)} placeholder="Nama komponen" />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 pb-2">
              <input type="checkbox" checked={cMulti} disabled={!!existing} onChange={(e) => setCMulti(e.target.checked)} /> Multisize (*)
            </label>
            <button onClick={addComp} className="bg-amber-500 hover:bg-amber-600 text-slate-900 rounded px-4 py-1.5 text-sm font-bold">Daftarkan</button>
          </div>
          {existing && <p className="text-xs text-amber-600 mt-1">Component Lock: kode sudah ada di master — nama & multisize terkunci.</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 mb-4">
        <label className="bg-blue-500 hover:bg-blue-600 text-white rounded px-3 py-2 text-sm font-semibold cursor-pointer text-center">
          Import BOM (Excel/CSV)
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onBomFile} />
        </label>
        <button onClick={downloadBomExcel} className="bg-green-600 hover:bg-green-700 text-white rounded px-3 py-2 text-sm font-semibold">
           Export BOM (Excel Backup)
        </button>
      </div>

      {bomPreview && (
        <div className="bg-white rounded-xl p-4 mb-4 border-l-4 border-purple-500">
          <h3 className="font-bold text-slate-700 mb-2">Hasil QA Import BOM</h3>
          <div className="flex flex-wrap gap-2 mb-3 text-sm font-semibold">
            <span className="bg-green-100 text-green-700 px-3 py-1 rounded">VALID: {bomPreview.valid.length}</span>
            <span className="bg-red-100 text-red-700 px-3 py-1 rounded">DITOLAK: {bomPreview.rejected.length}</span>
            <span className="bg-slate-100 text-slate-600 px-3 py-1 rounded">Sel diwarisi: {bomPreview.inherited}</span>
          </div>
          <label className="flex items-center gap-2 text-sm mb-3 bg-amber-50 border border-amber-200 rounded p-2">
            <input type="checkbox" checked={pruneOnImport} onChange={(e) => setPruneOnImport(e.target.checked)} />
            🧹 <b>Sinkronisasi:</b> hapus link lama di bawah root file ini yang tidak ada di file baru
          </label>
          {bomPreview.rejected.length > 0 && (
            <div className="overflow-auto max-h-[30vh] border rounded mb-3">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 sticky top-0"><tr>{["Baris", "level_0", "level_1", "level_2", "Alasan Ditolak"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
                <tbody>
                  {bomPreview.rejected.slice(0, 200).map((x) => (
                    <tr key={x.line} className="border-t bg-red-50">
                      <td className="px-3 py-1">{x.line}</td>
                      <td className="px-3 py-1 font-mono">{x.raw.level_0 || "(kosong)"}</td>
                      <td className="px-3 py-1 font-mono">{x.raw.level_1 || ""}</td>
                      <td className="px-3 py-1 font-mono">{x.raw.level_2 || ""}</td>
                      <td className="px-3 py-1 text-red-700">{x.reasons.join(" | ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button disabled={bomBusy || !bomPreview.valid.length} onClick={doBomImport}
              className="bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-slate-900 font-bold rounded px-6 py-2 text-sm">
              {bomBusy ? "Mengimport..." : `Import ${bomPreview.valid.length} Baris Valid`}
            </button>
            <button disabled={!bomPreview.rejected.length} onClick={downloadRejectedBom}
              className="bg-red-500 hover:bg-red-600 disabled:opacity-40 text-white font-bold rounded px-4 py-2 text-sm">Download Baris Ditolak</button>
            <button onClick={() => setBomPreview(null)} className="border rounded px-4 py-2 text-sm">Batal</button>
          </div>
        </div>
      )}

      <div key={`tree-${globalCode}-${size}`} className="bg-white rounded-xl p-4 mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="font-bold text-slate-700">Tree BOM (@ {size}) {globalCode && <span className="text-xs font-normal text-slate-500">— Filter: {globalCode}</span>}</h3>
          <div className="flex gap-2">
            <button onClick={exportPdfPack} className="bg-red-600 hover:bg-red-700 text-white rounded px-4 py-1.5 text-sm font-semibold">Export PDF Pack</button>
            <button onClick={exportSummary} className="bg-purple-600 text-white rounded px-4 py-1.5 text-sm">️ Summary WC</button>
            <button onClick={exportCsv} className="bg-green-600 text-white rounded px-4 py-1.5 text-sm">Export HPP</button>
          </div>
        </div>

        <div className="relative mb-3">
          <input
            className={inp + " pr-10"}
            placeholder="Cari kode/nama — lintas SEMUA artikel (traceability)..."
            value={bomSearch}
            onChange={(e) => setBomSearch(e.target.value)}
          />
          {bomSearch && (
            <button onClick={() => setBomSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 px-2"></button>
          )}
        </div>

        {bomSearch.trim() && (
          <div className="mb-3 bg-blue-50 border border-blue-200 rounded p-3">
            <h4 className="font-bold text-blue-700 text-sm mb-2">
              Traceability Lintas Artikel — "{bomSearch}" ({traceResults.length} kemunculan di semua pohon BOM)
            </h4>
            {traceResults.length === 0 ? (
              <p className="text-xs text-slate-500">Kode/nama tidak ditemukan di pohon BOM artikel mana pun.</p>
            ) : (
              <div className="space-y-2 max-h-[35vh] overflow-auto pr-1">
                {traceResults.map((t, i) => (
                  <div key={`${t.root}|${t.code}|${i}`} className="bg-white rounded p-2 border border-blue-100">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-purple-700">📦 {t.article ? t.article.namaArtikel : "(root tanpa artikel)"}</span>
                      {t.article && <span className="text-slate-500">{t.article.brand} · {t.article.jenisProduk}</span>}
                      <span className="bg-slate-100 rounded px-1.5 py-0.5 font-mono font-bold">L{t.level}</span>
                      <span className="text-slate-500">Labor di artikel ini: <b className="text-amber-600">{t.labor} mnt</b></span>
                      <button onClick={() => openTrace(t)}
                        className="ml-auto bg-blue-500 hover:bg-blue-600 text-white rounded px-2 py-1 text-[11px] font-semibold">
                        Buka di Tree
                      </button>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-600 break-all leading-5">
                      {t.chain.map((c, ci) => (
                        <span key={`${c}-${ci}`}>
                          {ci > 0 && <span className="text-slate-400"> → </span>}
                          <span className={c === t.code ? "bg-amber-100 text-amber-800 font-bold rounded px-1" : ""}>{c}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {filteredFlat.length === 0 ? (
          <p className="text-center text-slate-500 py-8">
            {artikel ? "Tidak ada BOM untuk artikel ini." : "Pilih artikel untuk melihat BOM tree."}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-100">
              <tr>{["", "Level / Kode", "Nama", "Labor (mnt)", "Harga (Rp)", "Aksi"].map((h, i) => <th key={i} className="text-left px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {filteredFlat.map((f) => {
                const bd = wcBreakdown(f.code);
                const open = expanded[f.code];
                const rootArticle = f.level === 0 ? articles.find((a) => a.globalCode && f.code.startsWith(a.globalCode)) : null;
                return (
                  <Fragment key={f.code}>
                    <tr className="border-t">
                      <td className="px-2 py-1.5">
                        {bd.length > 0 && <button onClick={() => setExpanded({ ...expanded, [f.code]: !open })} className="text-slate-500 hover:text-amber-600 font-bold">{open ? "▾" : "▸"}</button>}
                      </td>
                      <td className="px-3 py-1.5 font-mono" style={{ paddingLeft: 12 + f.level * 24 }}>
                        {rootArticle && <span className="text-xs text-purple-600 font-sans font-bold mr-2">📦 {rootArticle.namaArtikel}</span>}
                        L{f.level} · {resolveCode(f.code, size, f.multi)}{f.multi && <span className="ml-1 text-purple-600 text-xs">*</span>}
                      </td>
                      <td className="px-3 py-1.5">{f.name}</td>
                      <td className="px-3 py-1.5">{round3(laborMin(f.code))}</td>
                      <td className="px-3 py-1.5 font-semibold text-amber-700">{Math.round(priceOf(f.code)).toLocaleString("id-ID")}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <button title="Edit nama / multisize" className="text-blue-600 mr-2" onClick={() => setCompEdit({ id: f.code, name: f.name, multi: !!f.multi })}>✏️</button>
                        <button title="Pindah induk" className="text-purple-600 mr-2" onClick={() => setMoveState({ code: f.code, newParent: "" })}>🔀</button>
                        <button title="Lepaskan dari induk" className="text-amber-600 mr-2" onClick={() => detachLink(f.code)}>️</button>
                        <button title="Hapus komponen + linknya" className="text-red-600" onClick={() => deleteComp(f.code)}>️</button>
                      </td>
                    </tr>
                    {open && bd.map((b, i) => {
                      const c = costOfWc(b);
                      return (
                        <tr key={i} className="bg-slate-50 border-t">
                          <td></td>
                          <td className="px-3 py-1 text-xs text-slate-500" style={{ paddingLeft: 36 + f.level * 24 }}>└ {b.wc ? `${b.wc.area} · ${b.wc.name}` : "(tanpa WC)"}</td>
                          <td className="px-3 py-1 text-xs text-slate-500">rate {c.rate.toLocaleString("id-ID")} · FOH {c.foh}%</td>
                          <td className="px-3 py-1 text-xs">{b.min}</td>
                          <td className="px-3 py-1 text-xs font-semibold text-slate-600">{c.cost.toLocaleString("id-ID")}</td>
                          <td></td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="bg-white rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="font-bold text-slate-700">Mapping Elemen → Kode BOM <span className="text-xs font-normal text-slate-400">(baca-saja · diisi dari SMV Database)</span></h3>
        </div>
        {unmapped.length > 0 && (
          <div className="mb-3 bg-amber-50 border border-amber-300 rounded p-3 text-xs text-amber-800 flex flex-wrap items-center gap-2">
            ⚠️ <b>{unmapped.length} elemen belum di-map</b> ke kode komponen → labor-nya tidak masuk hitungan HPP.
            <button onClick={() => navigate("/smv")} className="bg-amber-500 hover:bg-amber-600 text-slate-900 rounded px-2 py-1 font-semibold">Buka SMV Database →</button>
          </div>
        )}
        {dupTags.length > 0 && (
          <div className="mb-3 bg-purple-50 border border-purple-300 rounded p-3 text-xs text-purple-800">
            ⚠️ <b>Tag kembar dalam pohon ini:</b> {dupTags.map(([t, arr]) => `${t} → ${arr.map((a) => `L${a.level}:${a.code}`).join(", ")}`).join(" · ")}.
          </div>
        )}
        {jobElements.length === 0 ? <p className="text-sm text-slate-500">Belum ada elemen kerja.</p> : (
          <table className="w-full text-sm">
            <thead className="bg-slate-100"><tr>{["Elemen", "SMV", "Tag", "Kode BOM (Level)", "Status"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
            <tbody>
              {jobElements.map((e) => {
                const code = mapOf[e.element];
                return (
                  <tr key={e.id} className="border-t">
                    <td className="px-3 py-1.5 font-semibold">{e.element}</td>
                    <td className="px-3 py-1.5 text-amber-600">{e.smv}</td>
                    <td className="px-3 py-1.5">{code ? <span className="bg-slate-200 rounded px-1 font-mono font-bold text-slate-700">{tagOf(code)}</span> : "—"}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{code ? `L${levelOf(code)} · ${code}` : "—"}</td>
                    <td className="px-3 py-1.5">{code ? <span className="text-green-700 text-xs font-semibold">ter-map</span> : <span className="text-red-600 text-xs font-semibold">belum di-map</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {compEdit && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[440px]">
            <h3 className="font-bold text-lg mb-1">Edit Komponen</h3>
            <p className="text-xs text-slate-500 font-mono mb-4">{compEdit.id}</p>
            <label className="text-xs font-semibold text-slate-600 block mb-3">Nama komponen
              <input className={inp} value={compEdit.name} onChange={(e) => setCompEdit({ ...compEdit, name: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-sm mb-4">
              <input type="checkbox" checked={compEdit.multi} onChange={(e) => setCompEdit({ ...compEdit, multi: e.target.checked })} /> Multisize (*)
            </label>
            <div className="flex justify-end gap-2">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setCompEdit(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={saveCompEdit}>Simpan</button>
            </div>
          </div>
        </div>
      )}

      {moveState && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[440px]">
            <h3 className="font-bold text-lg mb-1">Pindah Induk</h3>
            <p className="text-xs text-slate-500 font-mono mb-4">{moveState.code}</p>
            <label className="text-xs font-semibold text-slate-600 block mb-4">Induk baru
              <select className={inp} value={moveState.newParent} onChange={(e) => setMoveState({ ...moveState, newParent: e.target.value })}>
                <option value="">— pilih induk —</option>
                {comps.filter((c) => c.id !== moveState.code && !subtreeOf(moveState.code).has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setMoveState(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={saveMove}>Pindahkan</button>
            </div>
          </div>
        </div>
      )}

      {addChildModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[500px]">
            <h3 className="font-bold text-lg mb-1">Tambah Anak untuk {addChildModal.parentCode}</h3>
            <p className="text-xs text-slate-500 mb-4">Level {addChildModal.parentLevel} → Level {addChildModal.parentLevel + 1}</p>
            <label className="text-xs font-semibold text-slate-600 block mb-3">Kode Anak (harus sudah terdaftar di master)
              <select className={inp} onChange={(e) => e.target.value && addToPending(e.target.value)} defaultValue="">
                <option value="">— pilih kode anak —</option>
                {comps
                  .filter((c) => {
                    if (c.id === addChildModal.parentCode) return false;
                    if (links.some((l) => l.parent === addChildModal.parentCode && l.child === c.id)) return false;
                    return true;
                  })
                  .map((c) => <option key={c.id} value={c.id}>{c.id} {c.isMultisize ? "(*)" : ""}</option>)}
              </select>
            </label>
            <div className="bg-blue-50 border border-blue-200 rounded p-2 mb-4 text-xs text-blue-700">
              Kode belum ada? Daftarkan lewat form "Daftarkan Komponen Baru" di panel Tree Editor, atau lewat Import BOM (komponen dibuat otomatis).
            </div>
            <div className="flex justify-end gap-2">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setAddChildModal(null)}>Batal</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}