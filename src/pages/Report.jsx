import { useEffect, useMemo, useState } from "react";
import { getAll } from "../services/db";
import { SIZES, round3 } from "../utils/calc";
import { usePageState } from "../context/PageStateContext";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { exportAllCycleTime } from "../utils/exportCycleTime";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const low = (s) => (s || "").toString().trim().toLowerCase();
const normSize = (s) => (s || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");

const SIZE_COLS = ["200 x 090", "200 x 100", "200 x 120", "190 x 140", "200 x 140", "200 x 160", "200 x 180", "200 x 200"];

const LOGO_URL = "/logo.png";
const LOGO_PE_URL = "/logo-pe.png";
let _logoCache = null;
let _logoPeCache = null;

const loadLogo = async () => {
  if (_logoCache) return _logoCache;
  try {
    const res = await fetch(LOGO_URL);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => { _logoCache = reader.result; resolve(_logoCache); };
      reader.readAsDataURL(blob);
    });
  } catch { return null; }
};

const loadLogoPe = async () => {
  if (_logoPeCache) return _logoPeCache;
  try {
    const res = await fetch(LOGO_PE_URL);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => { _logoPeCache = reader.result; resolve(_logoPeCache); };
      reader.readAsDataURL(blob);
    });
  } catch { return null; }
};

const SIGNERS_KEY = "rpt.signers";
const loadSigners = () => {
  try {
    const saved = localStorage.getItem(SIGNERS_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch { return []; }
};
const saveSigners = (list) => {
  try { localStorage.setItem(SIGNERS_KEY, JSON.stringify(list)); } catch {}
};

const CT_SIGS_KEY = "rpt.ctSelections";
const loadCtSigs = () => {
  try {
    const saved = localStorage.getItem(CT_SIGS_KEY);
    return saved ? JSON.parse(saved) : { createdBy: "", reviewer1: "", reviewer2: "" };
  } catch { return { createdBy: "", reviewer1: "", reviewer2: "" }; }
};
const saveCtSigs = (s) => {
  try { localStorage.setItem(CT_SIGS_KEY, JSON.stringify(s)); } catch {}
};

const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

export default function Report() {
  const [tab, setTab] = usePageState("rpt.tab", "prod");
  const [articles, setArticles] = useState([]);
  const [smv, setSmv] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [maps, setMaps] = useState([]);
  const [lines, setLines] = useState([]);
  const [yamazumi, setYamazumi] = useState(null);
  const [busy, setBusy] = useState(false);

  // Production Report filter (dengan SIZE)
  const [kat, setKat] = usePageState("rpt.kat", "");
  const [jenis, setJenis] = usePageState("rpt.jenis", "");
  const [brand, setBrand] = usePageState("rpt.brand", "");
  const [artikel, setArtikel] = usePageState("rpt.artikel", "");
  const [size, setSize] = usePageState("rpt.size", "200 x 160");

  // Formulir CT filter (TANPA SIZE, state terpisah)
  const [sctKat, setSctKat] = usePageState("rpt.sctKat", "");
  const [sctJenis, setSctJenis] = usePageState("rpt.sctJenis", "");
  const [sctBrand, setSctBrand] = usePageState("rpt.sctBrand", "");
  const [sctArtikel, setSctArtikel] = usePageState("rpt.sctArtikel", "");
  const [sctLineName, setSctLineName] = usePageState("rpt.sctLine", "");

  const [projectCode, setProjectCode] = usePageState("rpt.project", "STD-CT.01/006");
  const [revision, setRevision] = usePageState("rpt.revision", "00");
  const [lokasi, setLokasi] = usePageState("rpt.lokasi", "ROYAL-1");

  const [signers, setSigners] = useState(loadSigners());
  const [showSigModal, setShowSigModal] = useState(false);
  const [editingSigner, setEditingSigner] = useState(null);
  const [newSignerName, setNewSignerName] = useState("");
  const [newSignerTitle, setNewSignerTitle] = useState("");
  const [newSignerSig, setNewSignerSig] = useState("");

  const [ctSigs, setCtSigs] = useState(loadCtSigs());

  useEffect(() => {
    (async () => {
      setArticles(await getAll("articles"));
      setSmv(await getAll("smv"));
      setWcs(await getAll("workcenters"));
      setMaps(await getAll("elemMap"));
      setLines(await getAll("lines"));
    })();
  }, []);

  useEffect(() => { saveCtSigs(ctSigs); }, [ctSigs]);

  const jobKey = useMemo(
    () => `${jenis}|${brand}|${artikel}|${size}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_"),
    [jenis, brand, artikel, size]
  );

  useEffect(() => {
    (async () => {
      const saved = (await getAll("yamazumi")).find((d) => d.id === jobKey);
      setYamazumi(saved || null);
    })();
  }, [jobKey]);

  // Opsi filter Production Report
  const jenisOpts = useMemo(() => [...new Set(articles.filter((a) => a.kategori === kat).map((a) => a.jenisProduk))], [articles, kat]);
  const brandOpts = useMemo(() => [...new Set(articles.filter((a) => a.jenisProduk === jenis).map((a) => a.brand))], [articles, jenis]);

  // Opsi filter Formulir CT (state terpisah)
  const sctJenisOpts = useMemo(() => [...new Set(articles.filter((a) => a.kategori === sctKat).map((a) => a.jenisProduk))], [articles, sctKat]);
  const sctBrandOpts = useMemo(() => [...new Set(articles.filter((a) => a.jenisProduk === sctJenis).map((a) => a.brand))], [articles, sctJenis]);
  const sctArtikelOpts = useMemo(() => {
    if (!sctJenis || !sctBrand) return [];
    return [...new Set(articles.filter((a) => a.jenisProduk === sctJenis && a.brand === sctBrand).map((a) => a.namaArtikel))];
  }, [articles, sctJenis, sctBrand]);

  // FIX: Filter line yang lebih forgiving
  const sctLineOpts = useMemo(() => {
    if (!sctArtikel) return lines; // FIX: kalau belum pilih artikel, tampilkan SEMUA line
    const normArt = low(sctArtikel);
    const normJenis = low(sctJenis);
    // Coba match strict dulu
    let matched = lines.filter((l) => low(l.baseArticle) === normArt && low(l.jenisProduk) === normJenis);
    // Kalau tidak ada yang match, coba match hanya berdasarkan artikel
    if (matched.length === 0) {
      matched = lines.filter((l) => low(l.baseArticle) === normArt);
    }
    // Kalau masih tidak ada, tampilkan semua line (fallback)
    if (matched.length === 0) {
      return lines;
    }
    return matched;
  }, [sctArtikel, sctJenis, lines]);

  const sctSelectedLine = useMemo(() => lines.find((l) => low(l.name) === low(sctLineName)), [sctLineName, lines]);
  const sctSelectedArticle = useMemo(() => articles.find((a) => low(a.namaArtikel) === low(sctArtikel) && low(a.jenisProduk) === low(sctJenis) && low(a.brand) === low(sctBrand)), [sctArtikel, sctJenis, sctBrand, articles]);

  // Production Report data
  const jobRows = useMemo(() => {
    const normArt = low(artikel);
    const normJenis = low(jenis);
    const normBrand = low(brand);
    const normSz = normSize(size);
    return smv
      .filter((r) => {
        const matchArt = low(r.artikel) === normArt;
        const matchJenis = low(r.jenisProduk) === normJenis;
        const matchBrand = low(r.brand) === normBrand;
        const matchSize = normSize(r.size) === normSz || r.size === "SEMUA";
        return matchArt && matchJenis && matchBrand && matchSize;
      })
      .sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
  }, [smv, jenis, brand, artikel, size]);

  const totalSMV = round3(jobRows.reduce((s, r) => s + (r.smv || 0), 0));
  const takt = yamazumi?.target ? round3(60 / yamazumi.target) : 0;
  const opsN = yamazumi?.ops || 0;
  const targetOutput = yamazumi?.target || 0;
  const capacity = totalSMV > 0 ? Math.floor((opsN * 420) / totalSMV) : 0;

  const wcName = (id) => (wcs.find((w) => w.id === id) || {}).name || "—";
  const alloc = yamazumi?.alloc || {};
  const opTotals = useMemo(() => {
    const t = Array.from({ length: opsN }, () => 0);
    jobRows.forEach((r) => { const op = alloc[r.id]; if (op >= 1 && op <= opsN) t[op - 1] += r.smv || 0; });
    return t.map(round3);
  }, [jobRows, alloc, opsN]);

  const wcGroups = useMemo(() => {
    const groups = {};
    jobRows.forEach((r) => { const wc = wcName(r.wcId); if (!groups[wc]) groups[wc] = []; groups[wc].push(r); });
    return groups;
  }, [jobRows, wcs]);

  const statusOf = (t) => {
    if (t === 0) return { label: "IDLE", cls: "bg-slate-200" };
    if (takt === 0) return { label: "NO TARGET", cls: "bg-blue-100" };
    const ratio = t / takt;
    if (ratio > 1.1) return { label: "OVERLOAD", cls: "bg-red-100" };
    if (ratio > 1.0) return { label: "TIGHT", cls: "bg-orange-100" };
    if (ratio < 0.7) return { label: "UNDER", cls: "bg-yellow-100" };
    return { label: "OK", cls: "bg-green-100" };
  };

  // Formulir CT data (pakai sct state, TANPA filter size)
  const summaryCTRows = useMemo(() => {
    if (!sctSelectedArticle) return [];
    const normArt = low(sctArtikel);
    const normJenis = low(sctJenis);
    const normBrand = low(sctBrand);
    const articleMaps = maps.filter((m) => low(m.artikel) === normArt && low(m.jenisProduk) === normJenis && low(m.brand) === normBrand);
    const elemToCode = {};
    articleMaps.forEach((m) => { elemToCode[m.element] = m.producesCode; });
    const articleSmv = smv.filter((r) => {
      const matchArt = low(r.artikel) === normArt;
      const matchJenis = low(r.jenisProduk) === normJenis;
      const matchBrand = low(r.brand) === normBrand;
      return matchArt && matchJenis && matchBrand;
    });
    const wcMap = new Map(wcs.map((w) => [w.id, w]));
    const groups = {};
    articleSmv.forEach((r) => {
      const wc = wcMap.get(r.wcId);
      if (!wc) return;
      const area = wc.area || "—";
      const bp = wc.branchPlant || "—";
      const wcNameVal = wc.name || "—";
      const code = elemToCode[r.element];
      const partComp = code ? code.slice(0, 2).toUpperCase() : "";
      const key = `${area}|${partComp}|${bp}|${wcNameVal}`;
      if (!groups[key]) groups[key] = { area, partComp, bp, wcName: wcNameVal, sizes: {} };
      const sizeKey = normSize(r.size);
      if (r.size === "SEMUA") {
        SIZE_COLS.forEach((s) => { groups[key].sizes[s] = (groups[key].sizes[s] || 0) + (r.smv || 0); });
      } else {
        const matchedSize = SIZE_COLS.find((s) => normSize(s) === sizeKey);
        if (matchedSize) groups[key].sizes[matchedSize] = (groups[key].sizes[matchedSize] || 0) + (r.smv || 0);
      }
    });
    return Object.values(groups)
      .map((g) => ({ ...g, sizeValues: SIZE_COLS.map((s) => round3(g.sizes[s] || 0)) }))
      .sort((a, b) => a.area.localeCompare(b.area) || a.partComp.localeCompare(b.partComp) || a.wcName.localeCompare(b.wcName));
  }, [sctSelectedArticle, sctArtikel, sctJenis, sctBrand, smv, maps, wcs]);

  const addWatermark = async (doc) => {
    const logoPe = await loadLogoPe();
    if (!logoPe) return;
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      const pw = doc.internal.pageSize.getWidth();
      const ph = doc.internal.pageSize.getHeight();
      doc.setGState(new doc.GState({ opacity: 0.08 }));
      doc.addImage(logoPe, "PNG", pw / 2 - 40, ph / 2 - 40, 80, 80);
      doc.setGState(new doc.GState({ opacity: 1 }));
    }
  };

  useEffect(() => {
    if (!artikel) return;
    getAll("artRevisions").then((all) => {
      const nos = all.filter((r) => r.status === "Disetujui" && String(r.artikel).toUpperCase() === String(artikel).toUpperCase()).map((r) => r.no);
      setRevision(nos.length ? String(Math.max(...nos)).padStart(2, "0") : "00");
    }).catch(() => {});
  }, [artikel]);

  const downloadAllCT = async () => {
    setBusy(true);
    try {
      const res = await exportAllCycleTime({ revision, location: lokasi });
      if (res.skipped.length) alert(`${res.rows} baris diexport. Ukuran di luar template tidak ikut: ${res.skipped.join(", ")}`);
    } catch (e) { alert("Gagal export: " + e.message); }
    setBusy(false);
  };

  const getSigner = (id) => signers.find(s => s.id === id);

  const handleSaveSigner = async () => {
    if (!newSignerName.trim()) return alert("Nama wajib diisi!");
    const newSigner = {
      id: editingSigner?.id || `s_${Date.now()}`,
      name: newSignerName.trim(),
      title: newSignerTitle.trim() || "Product Engineering",
      signature: newSignerSig || editingSigner?.signature || ""
    };
    let updated;
    if (editingSigner) {
      updated = signers.map(s => s.id === editingSigner.id ? newSigner : s);
    } else {
      updated = [...signers, newSigner];
    }
    setSigners(updated);
    saveSigners(updated);
    setEditingSigner(null);
    setNewSignerName("");
    setNewSignerTitle("");
    setNewSignerSig("");
  };

  const handleEditSigner = (signer) => {
    setEditingSigner(signer);
    setNewSignerName(signer.name);
    setNewSignerTitle(signer.title);
    setNewSignerSig(signer.signature || "");
  };

  const handleDeleteSigner = (id) => {
    if (!confirm("Hapus signer ini?")) return;
    const updated = signers.filter(s => s.id !== id);
    setSigners(updated);
    saveSigners(updated);
    setCtSigs(prev => ({
      createdBy: prev.createdBy === id ? "" : prev.createdBy,
      reviewer1: prev.reviewer1 === id ? "" : prev.reviewer1,
      reviewer2: prev.reviewer2 === id ? "" : prev.reviewer2
    }));
  };

  const handleSignatureUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return alert("Hanya file gambar!");
    if (file.size > 500000) return alert("Maks 500KB!");
    try {
      const base64 = await fileToBase64(file);
      setNewSignerSig(base64);
    } catch { alert("Gagal upload!"); }
  };

  // ====== DOWNLOAD PRODUCTION REPORT PDF ======
  const downloadProdPdf = async () => {
    if (!artikel) return alert("Pilih artikel dulu!");
    if (jobRows.length === 0) return alert("Tidak ada data SMV.");
    setBusy(true);
    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pw = doc.internal.pageSize.getWidth();
      const ph = doc.internal.pageSize.getHeight();
      const margin = 12;
      let yPos = margin;

      const logo = await loadLogo();
      if (logo) doc.addImage(logo, "PNG", margin, yPos, 14, 14);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      doc.text("TIMEPRO APP - Production Report", margin + 18, yPos + 5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" }), margin + 18, yPos + 11);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(180, 83, 9);
      doc.text(artikel || "-", pw - margin, yPos + 5, { align: "right" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(`${jenis} - ${brand} - ${size}`, pw - margin, yPos + 11, { align: "right" });
      yPos += 22;

      const kpis = [
        { label: "Total Elemen", value: jobRows.length.toString(), color: [30, 41, 59] },
        { label: "Total SMV", value: `${totalSMV} mnt`, color: [180, 83, 9] },
        { label: "Takt Time", value: takt > 0 ? `${takt} mnt` : "-", color: [30, 41, 59] },
        { label: "Target Output", value: targetOutput > 0 ? `${targetOutput} pcs/jam` : "-", color: [30, 41, 59] },
        { label: "Kapasitas/Shift", value: capacity > 0 ? `${capacity} pcs` : "-", color: [22, 163, 74] },
        { label: "Operator", value: opsN > 0 ? `${opsN} orang` : "-", color: [30, 41, 59] },
      ];
      const cardW = (pw - 2 * margin - 6) / 3;
      kpis.forEach((kpi, i) => {
        const row = Math.floor(i / 3);
        const col = i % 3;
        const x = margin + col * (cardW + 3);
        const y = yPos + row * 20;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, y, cardW, 18, 2, 2, "FD");
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(kpi.label, x + cardW / 2, y + 6, { align: "center" });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(...kpi.color);
        doc.text(kpi.value, x + cardW / 2, y + 14, { align: "center" });
      });
      yPos += 42;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("Detail Proses (Routing)", margin, yPos);
      yPos += 4;

      const routingData = jobRows.map((r, i) => [(i + 1).toString(), r.element, wcName(r.wcId), r.pic || "-", round3(r.smv).toString()]);
      routingData.push(["", "TOTAL", "", "", totalSMV.toString()]);

      autoTable(doc, {
        startY: yPos,
        head: [["No", "Elemen Kerja", "Work Center", "PIC", "SMV (mnt)"]],
        body: routingData,
        theme: "grid",
        headStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: "bold", fontSize: 7 },
        styles: { fontSize: 7, cellPadding: 1.5 },
      });
      yPos = doc.lastAutoTable.finalY + 8;

      if (yamazumi && opsN > 0) {
        if (yPos > ph - 80) { doc.addPage(); yPos = margin; }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.text("Yamazumi - Beban per Operator", margin, yPos);
        yPos += 4;

        const chartWidth = pw - 2 * margin;
        const chartHeight = 40;
        const maxLoad = Math.max(...opTotals, 1);
        const barWidth = chartWidth / opsN - 2;

        opTotals.forEach((load, i) => {
          const x = margin + i * (barWidth + 2);
          const barHeight = (load / maxLoad) * chartHeight;
          const y = yPos + chartHeight - barHeight;
          const st = statusOf(load);
          doc.setFillColor(...(st.label === "OVERLOAD" ? [239, 68, 68] : st.label === "TIGHT" ? [249, 115, 22] : st.label === "UNDER" ? [234, 179, 8] : [16, 185, 129]));
          doc.rect(x, y, barWidth, barHeight, "F");
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6);
          doc.setTextColor(30, 41, 59);
          doc.text(`Op${i + 1}`, x + barWidth / 2, yPos + chartHeight + 3, { align: "center" });
          doc.text(`${load}`, x + barWidth / 2, y - 1, { align: "center" });
        });

        if (takt > 0) {
          const taktY = yPos + chartHeight - (takt / maxLoad) * chartHeight;
          doc.setDrawColor(239, 68, 68);
          doc.setLineWidth(0.3);
          doc.line(margin, taktY, pw - margin, taktY);
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6);
          doc.text(`Takt: ${takt}`, pw - margin, taktY - 1, { align: "right" });
        }
        yPos += chartHeight + 10;

        if (yPos > ph - 40) { doc.addPage(); yPos = margin; }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.text("Status Beban Operator:", margin, yPos);
        yPos += 4;

        const opSummary = opTotals.map((t, i) => {
          const st = statusOf(t);
          return [`Op ${i + 1}`, `${t} mnt`, st.label, takt > 0 ? `${round3((t / takt) * 100)}%` : "-"];
        });

        autoTable(doc, {
          startY: yPos,
          head: [["Operator", "Beban", "Status", "vs Takt"]],
          body: opSummary,
          theme: "grid",
          headStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: "bold", fontSize: 7 },
          styles: { fontSize: 7, cellPadding: 1.5 },
        });
        yPos = doc.lastAutoTable.finalY + 8;
      } else {
        yPos += 5;
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text("Layout Yamazumi belum disimpan untuk artikel & ukuran ini.", margin, yPos);
        yPos += 10;
      }

      if (yPos > ph - 60) { doc.addPage(); yPos = margin; }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("Ringkasan per Work Center", margin, yPos);
      yPos += 4;

      const wcSummary = Object.entries(wcGroups).map(([wc, rows]) => {
        const total = rows.reduce((s, r) => s + (r.smv || 0), 0);
        const opsInWc = new Set(rows.filter((r) => alloc[r.id]).map((r) => alloc[r.id])).size;
        return [wc, rows.length.toString(), round3(total).toString(), opsInWc > 0 ? opsInWc.toString() : "-"];
      });

      autoTable(doc, {
        startY: yPos,
        head: [["Work Center", "# Elemen", "Total SMV", "# Operator"]],
        body: wcSummary,
        theme: "grid",
        headStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: "bold", fontSize: 7 },
        styles: { fontSize: 7, cellPadding: 1.5 },
      });

      await addWatermark(doc);

      const pageCount = doc.internal.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.text(`Generated by TIMEPRO APP - Royal Corp PE - Page ${i} of ${pageCount}`, pw / 2, ph - 8, { align: "center" });
      }

      doc.save(`Report_${artikel || "job"}_${size.replace(/\s/g, "_")}.pdf`);
    } catch (e) {
      console.error("PDF export error:", e);
      alert("Gagal export PDF: " + e.message);
    }
    setBusy(false);
  };

  // ====== DOWNLOAD SUMMARY CT PDF ======
  const downloadSummaryCT = async () => {
    if (!sctArtikel) return alert("Pilih artikel dulu!");
    if (!sctSelectedLine) return alert("Pilih Line Production dulu!");
    if (summaryCTRows.length === 0) return alert("Tidak ada data SMV.");
    setBusy(true);
    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pw = doc.internal.pageSize.getWidth();
      const ph = doc.internal.pageSize.getHeight();
      const margin = 10;
      let yPos = margin;

      const globalCode = sctSelectedArticle.globalCode || "-";
      const lineNameUpper = (sctSelectedLine.name || "").toUpperCase();
      let lineType = sctSelectedLine.category || "-";
      if (lineNameUpper.includes("LOW")) lineType = "LOW END";
      else if (lineNameUpper.includes("MID")) lineType = "MIDDLE END";
      else if (lineNameUpper.includes("HIGH")) lineType = "HIGH END";
      
      const lineBP = sctSelectedLine.branchPlant || lokasi;
      const today = new Date().toLocaleDateString("id-ID");

      const logo = await loadLogo();
      if (logo) doc.addImage(logo, "PNG", margin, yPos, 18, 18);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(30, 41, 59);
      doc.text("FORMULIR CYCLE TIME", pw / 2, yPos + 7, { align: "center" });
      doc.text("(REVIEW)", pw / 2, yPos + 14, { align: "center" });
      yPos += 28;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);

      const leftCol = margin;
      const rightCol = pw / 2 + 5;
      const labelW = 32;

      const infoRows = [
        ["JENIS PRODUK", ":", sctJenis.toUpperCase(), "JENIS LINE", ":", lineType.toUpperCase()],
        ["BRAND", ":", sctBrand.toUpperCase(), "KODE PROJECT", ":", projectCode],
        ["ARTIKEL", ":", sctArtikel.toUpperCase(), "TGL UPDATE", ":", today],
        ["KODE GLOBAL", ":", globalCode, "NO. REVISI", ":", revision],
        ["LOKASI PRODUKSI", ":", lineBP, "", "", ""],
      ];

      infoRows.forEach((row, i) => {
        const y = yPos + i * 9;
        doc.setFont("helvetica", "bold");
        doc.text(row[0], leftCol, y);
        doc.setFont("helvetica", "normal");
        doc.text(row[1], leftCol + labelW - 5, y);
        doc.text(row[2], leftCol + labelW, y);
        if (row[3]) {
          doc.setFont("helvetica", "bold");
          doc.text(row[3], rightCol, y);
          doc.setFont("helvetica", "normal");
          doc.text(row[4], rightCol + labelW - 5, y);
          doc.text(row[5], rightCol + labelW, y);
        }
      });
      yPos += 50;

      const tableHead = [["AREA", "PART", "BP", "WORK CENTER", "200 x 090", "200 x 100", "200 x 120", "190 x 140", "200 x 140", "200 x 160", "200 x 180", "200 x 200"]];

      const tableBody = summaryCTRows.map(row => [
        row.area || "-",
        row.partComp || "-",
        row.bp || "-",
        row.wcName || "-",
        (row.sizeValues[0] || 0).toFixed(1),
        (row.sizeValues[1] || 0).toFixed(1),
        (row.sizeValues[2] || 0).toFixed(1),
        (row.sizeValues[3] || 0).toFixed(1),
        (row.sizeValues[4] || 0).toFixed(1),
        (row.sizeValues[5] || 0).toFixed(1),
        (row.sizeValues[6] || 0).toFixed(1),
        (row.sizeValues[7] || 0).toFixed(1)
      ]);

      autoTable(doc, {
        startY: yPos,
        head: tableHead,
        body: tableBody,
        theme: 'grid',
        headStyles: { 
          fillColor: [30, 41, 59], 
          textColor: [255, 255, 255], 
          fontStyle: 'bold',
          fontSize: 7,
          cellPadding: 1.5,
          halign: 'center'
        },
        bodyStyles: {
          fontSize: 6,
          cellPadding: 1
        },
        styles: {
          fontSize: 6,
          cellPadding: 1,
          overflow: 'linebreak'
        }
      });

      yPos = doc.lastAutoTable.finalY + 5;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      doc.setTextColor(100, 116, 139);
      doc.text("F-PEN-03/0", pw - margin, yPos, { align: "right" });

      const creator = getSigner(ctSigs.createdBy);
      const reviewer1 = getSigner(ctSigs.reviewer1);
      const reviewer2 = getSigner(ctSigs.reviewer2);

      let sigY = ph - 45;
      doc.setDrawColor(30, 41, 59);
      doc.setLineWidth(0.3);

      const sigPositions = [
        { label: "Dibuat Oleh,", x: pw * 0.20, signer: creator },
        { label: "Diperiksa Oleh,", x: pw * 0.55, signer: reviewer1 },
        { label: "Diperiksa Oleh,", x: pw * 0.82, signer: reviewer2 },
      ];

      sigPositions.forEach((pos) => {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(30, 41, 59);
        doc.text(pos.label, pos.x, sigY, { align: "center" });
      });

      sigY += 3;
      sigPositions.forEach((pos) => {
        if (pos.signer?.signature) {
          try {
            doc.addImage(pos.signer.signature, "PNG", pos.x - 15, sigY, 30, 12);
          } catch (e) { console.warn("Signature image failed:", e); }
        }
      });

      sigY += 14;
      sigPositions.forEach((pos) => {
        doc.setDrawColor(100, 116, 139);
        doc.line(pos.x - 20, sigY, pos.x + 20, sigY);
      });

      sigY += 4;
      sigPositions.forEach((pos) => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(30, 41, 59);
        doc.text(`( ${pos.signer?.name || "-"} )`, pos.x, sigY, { align: "center" });
      });

      sigY += 4;
      sigPositions.forEach((pos) => {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        doc.text(pos.signer?.title || "", pos.x, sigY, { align: "center" });
      });

      doc.save(`FormulirCT_${sctArtikel}_${sctSelectedLine.name}_${today.replace(/\//g, "-")}.pdf`);
    } catch (e) {
      console.error("Summary CT PDF error:", e);
      alert("Gagal generate PDF: " + e.message);
    }
    setBusy(false);
  };

  // ====== DOWNLOAD SUMMARY CT EXCEL ======
  const downloadSummaryCTExcel = async () => {
    if (!sctArtikel) return alert("Pilih artikel dulu!");
    if (!sctSelectedLine) return alert("Pilih Line Production dulu!");
    if (summaryCTRows.length === 0) return alert("Tidak ada data SMV.");
    setBusy(true);
    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const wb = XLSX.utils.book_new();
      const wsData = [];

      const globalCode = sctSelectedArticle.globalCode || "-";
      const lineNameUpper = (sctSelectedLine.name || "").toUpperCase();
      let lineType = sctSelectedLine.category || "-";
      if (lineNameUpper.includes("LOW")) lineType = "LOW END";
      else if (lineNameUpper.includes("MID")) lineType = "MIDDLE END";
      else if (lineNameUpper.includes("HIGH")) lineType = "HIGH END";
      
      const lineBP = sctSelectedLine.branchPlant || lokasi;
      const today = new Date().toLocaleDateString("id-ID");

      wsData.push(["", "", "", "", "FORMULIR CYCLE TIME", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "(REVIEW)", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["JENIS PRODUK", ":", sctJenis.toUpperCase(), "", "", "", "", "JENIS LINE", ":", lineType.toUpperCase(), "", "", "", ""]);
      wsData.push(["BRAND", ":", sctBrand.toUpperCase(), "", "", "", "", "KODE PROJECT", ":", projectCode, "", "", "", ""]);
      wsData.push(["ARTIKEL", ":", sctArtikel.toUpperCase(), "", "", "", "", "TGL UPDATE", ":", today, "", "", "", ""]);
      wsData.push(["KODE GLOBAL", ":", globalCode, "", "", "", "", "NO. REVISI", ":", revision, "", "", "", ""]);
      wsData.push(["LOKASI PRODUKSI", ":", lineBP, "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["AREA", "PART COMPONENT", "BP", "WORK CENTER", "CYCLE TIME (MENIT)", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", ...SIZE_COLS]);

      summaryCTRows.forEach((row) => {
        wsData.push([row.area, row.partComp || "-", row.bp, row.wcName, ...row.sizeValues.map(v => v.toFixed(1))]);
      });

      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);

      const creator = getSigner(ctSigs.createdBy);
      const reviewer1 = getSigner(ctSigs.reviewer1);
      const reviewer2 = getSigner(ctSigs.reviewer2);

      wsData.push(["", "", "", "", "", "", "", "", "Dibuat Oleh,", "", "", "Diperiksa Oleh,", "", "Diperiksa Oleh,"]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", `( ${creator?.name || "-"} )`, "", "", `( ${reviewer1?.name || "-"} )`, "", `( ${reviewer2?.name || "-"} )`]);
      wsData.push(["", "", "", "", "", "", "", "", "", "", "", "", "", ""]);
      wsData.push(["", "", "", "", "", "", "", "", creator?.title || "", "", "", reviewer1?.title || "", "", reviewer2?.title || ""]);

      const ws = XLSX.utils.aoa_to_sheet(wsData);

      ws["!cols"] = [
        { wch: 20 }, { wch: 15 }, { wch: 10 }, { wch: 35 },
        { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
        { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
        { wch: 22 }, { wch: 22 },
      ];

      ws["!merges"] = [
        { s: { r: 0, c: 4 }, e: { r: 1, c: 9 } },
        { s: { r: 9, c: 4 }, e: { r: 9, c: 11 } },
        { s: { r: 3, c: 2 }, e: { r: 3, c: 5 } },
        { s: { r: 4, c: 2 }, e: { r: 4, c: 5 } },
        { s: { r: 5, c: 2 }, e: { r: 5, c: 5 } },
        { s: { r: 6, c: 2 }, e: { r: 6, c: 5 } },
        { s: { r: 7, c: 2 }, e: { r: 7, c: 5 } },
        { s: { r: 3, c: 9 }, e: { r: 3, c: 11 } },
        { s: { r: 4, c: 9 }, e: { r: 4, c: 11 } },
        { s: { r: 5, c: 9 }, e: { r: 5, c: 11 } },
        { s: { r: 6, c: 9 }, e: { r: 6, c: 11 } },
      ];

      XLSX.utils.book_append_sheet(wb, ws, "Formulir CT");

      const fileName = `FormulirCT_${sctArtikel}_${sctSelectedLine.name}_${today.replace(/\//g, "-")}.xlsx`;
      XLSX.writeFile(wb, fileName);
    } catch (e) {
      console.error("Excel export error:", e);
      alert("Gagal generate Excel: " + e.message);
    }
    setBusy(false);
  };

  const today = new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });

  return (
    <div>
      <h2 className="text-xl font-bold text-slate-800 mb-4">Report & Export</h2>

      <div className="flex gap-2 mb-4 border-b border-slate-200">
        <button
          onClick={() => setTab("prod")}
          className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "prod" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"}`}
        >
          Production Report
        </button>
        <button
          onClick={() => setTab("sct")}
          className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "sct" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"}`}
        >
          Formulir Cycle Time
        </button>
        <button
          type="button"
          onClick={() => setShowSigModal(true)}
          className="px-4 py-2 rounded-t text-sm font-semibold bg-slate-100 border border-slate-300 text-slate-600 hover:bg-slate-200 ml-auto"
        >
          Kelola Signature
        </button>
        <button type="button" disabled={busy} onClick={downloadAllCT} className="px-4 py-2 rounded text-sm font-semibold bg-amber-600 text-white">
          {busy ? "Memproses…" : "Export All Cycle Time"}
        </button>
      </div>

      {/* ====== TAB PRODUCTION REPORT (dengan SIZE) ====== */}
      {tab === "prod" && (
        <>
          <div className="bg-white rounded-xl p-4 mb-4 grid grid-cols-2 md:grid-cols-6 gap-2">
            <select className={inp} value={kat} onChange={(e) => { setKat(e.target.value); setJenis(""); setBrand(""); setArtikel(""); }}>
              <option value="">Kategori</option>
              {[...new Set(articles.map((a) => a.kategori))].map((k) => <option key={k}>{k}</option>)}
            </select>
            <select className={inp} value={jenis} onChange={(e) => { setJenis(e.target.value); setBrand(""); setArtikel(""); }}>
              <option value="">Jenis</option>{jenisOpts.map((k) => <option key={k}>{k}</option>)}
            </select>
            <select className={inp} value={brand} onChange={(e) => { setBrand(e.target.value); setArtikel(""); }}>
              <option value="">Brand</option>{brandOpts.map((k) => <option key={k}>{k}</option>)}
            </select>
            <select className={inp} value={artikel} onChange={(e) => setArtikel(e.target.value)}>
              <option value="">Artikel</option>
              {articles.filter((a) => a.jenisProduk === jenis && a.brand === brand).map((a) => <option key={a.id}>{a.namaArtikel}</option>)}
            </select>
            <select className={inp} value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select>
            <button disabled={busy || !artikel} onClick={downloadProdPdf}
              className="bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 text-white font-semibold rounded py-1.5 text-sm">
              {busy ? "Membuat PDF..." : "Download PDF"}
            </button>
          </div>

          {artikel && jobRows.length === 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-700 mb-4">
              Artikel <b>{artikel}</b> @ {size} tidak punya data SMV.
            </div>
          )}
          <div className="bg-white rounded-xl p-6">
            <div className="flex items-start justify-between mb-4 border-b pb-3">
              <div>
                <h3 className="text-xl font-bold text-slate-900">TIMEPRO APP - Production Report</h3>
                <p className="text-sm text-slate-500">{today}</p>
              </div>
              <div className="text-right">
                <div className="text-sm text-slate-500">Artikel</div>
                <div className="text-lg font-bold text-amber-700">{artikel || "-"}</div>
                <div className="text-xs text-slate-500">{size}</div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 mb-6">
              <div className="border rounded p-2 text-center"><div className="text-xs text-slate-500">Total Elemen</div><div className="font-bold">{jobRows.length}</div></div>
              <div className="border rounded p-2 text-center"><div className="text-xs text-slate-500">Total SMV</div><div className="font-bold text-amber-700">{totalSMV} mnt</div></div>
              <div className="border rounded p-2 text-center"><div className="text-xs text-slate-500">Takt Time</div><div className="font-bold">{takt || "-"} mnt</div></div>
            </div>
            <h4 className="font-bold text-slate-800 mb-2">Detail Proses (Routing)</h4>
            <div className="overflow-auto max-h-96 border rounded mb-6">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 sticky top-0">
                  <tr>{["No", "Elemen Kerja", "Work Center", "PIC", "SMV (mnt)"].map((h) => <th key={h} className="border px-2 py-1 text-left">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {jobRows.map((r, i) => (
                    <tr key={r.id} className="border-t">
                      <td className="border px-2 py-1">{i + 1}</td>
                      <td className="border px-2 py-1 font-semibold">{r.element}</td>
                      <td className="border px-2 py-1">{wcName(r.wcId)}</td>
                      <td className="border px-2 py-1">{r.pic || "-"}</td>
                      <td className="border px-2 py-1 text-right font-semibold text-amber-700">{r.smv}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="border px-2 py-1" colSpan={4}>TOTAL</td>
                    <td className="border px-2 py-1 text-right text-amber-700">{totalSMV}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {yamazumi && opsN > 0 && (
              <>
                <h4 className="font-bold text-slate-800 mb-2">Yamazumi - Beban per Operator</h4>
                <div className="mb-4 p-3 bg-slate-50 rounded">
                  <div className="flex items-end gap-2 h-32">
                    {opTotals.map((load, i) => {
                      const maxLoad = Math.max(...opTotals, 1);
                      const height = (load / maxLoad) * 100;
                      const st = statusOf(load);
                      return (
                        <div key={i} className="flex-1 flex flex-col items-center">
                          <div className="text-xs font-bold text-slate-700">{load}</div>
                          <div className={`w-full rounded-t ${st.label === "OVERLOAD" ? "bg-red-500" : st.label === "TIGHT" ? "bg-orange-500" : st.label === "UNDER" ? "bg-yellow-500" : "bg-green-500"}`} style={{ height: `${height}%` }}></div>
                          <div className="text-xs text-slate-600 mt-1">Op{i + 1}</div>
                        </div>
                      );
                    })}
                  </div>
                  {takt > 0 && (
                    <div className="text-xs text-red-600 mt-2 text-center">Takt Time: {takt} mnt</div>
                  )}
                </div>
              </>
            )}
            <div className="mt-6 pt-3 border-t text-xs text-slate-400 text-center">
              Generated by TIMEPRO APP - Royal Corp PE
            </div>
          </div>
        </>
      )}

      {/* ====== TAB FORMULIR CYCLE TIME (TANPA SIZE) ====== */}
      {tab === "sct" && (
        <>
          <div className="bg-white rounded-xl p-4 mb-4">
            <h3 className="font-bold text-slate-700 mb-3">Formulir Cycle Time (Review)</h3>
            <p className="text-xs text-slate-500 mb-3">Generate formulir cycle time per work center dalam format PDF/Excel profesional</p>

            {/* Search fields (TANPA size) */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-3 p-3 bg-slate-50 border border-slate-200 rounded">
              <select className={inp} value={sctKat} onChange={(e) => { setSctKat(e.target.value); setSctJenis(""); setSctBrand(""); setSctArtikel(""); setSctLineName(""); }}>
                <option value="">Kategori</option>
                {[...new Set(articles.map((a) => a.kategori))].map((k) => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={sctJenis} onChange={(e) => { setSctJenis(e.target.value); setSctBrand(""); setSctArtikel(""); setSctLineName(""); }} disabled={!sctKat}>
                <option value="">Jenis</option>{sctJenisOpts.map((k) => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={sctBrand} onChange={(e) => { setSctBrand(e.target.value); setSctArtikel(""); setSctLineName(""); }} disabled={!sctJenis}>
                <option value="">Brand</option>{sctBrandOpts.map((k) => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={sctArtikel} onChange={(e) => { setSctArtikel(e.target.value); setSctLineName(""); }} disabled={!sctBrand}>
                <option value="">Artikel</option>
                {sctArtikelOpts.map((a) => <option key={a}>{a}</option>)}
              </select>
              <select className={inp} value={sctLineName} onChange={(e) => setSctLineName(e.target.value)} disabled={!sctArtikel}>
                <option value="">Pilih Line Production</option>
                {sctLineOpts.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.branchPlant})</option>)}
              </select>
            </div>

            {/* Signature dropdowns */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3 p-3 bg-blue-50 border border-blue-200 rounded">
              <label className="text-xs font-semibold text-slate-600">Dibuat Oleh
                <select className={inp} value={ctSigs.createdBy} onChange={(e) => setCtSigs({...ctSigs, createdBy: e.target.value})}>
                  <option value="">- Pilih -</option>
                  {signers.map(s => <option key={s.id} value={s.id}>{s.name} - {s.title}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Diperiksa Oleh (1)
                <select className={inp} value={ctSigs.reviewer1} onChange={(e) => setCtSigs({...ctSigs, reviewer1: e.target.value})}>
                  <option value="">- Pilih -</option>
                  {signers.map(s => <option key={s.id} value={s.id}>{s.name} - {s.title}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Diperiksa Oleh (2)
                <select className={inp} value={ctSigs.reviewer2} onChange={(e) => setCtSigs({...ctSigs, reviewer2: e.target.value})}>
                  <option value="">- Pilih -</option>
                  {signers.map(s => <option key={s.id} value={s.id}>{s.name} - {s.title}</option>)}
                </select>
              </label>
            </div>

            {/* Lokasi, Project, Revisi + Buttons */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
              <label className="text-xs font-semibold text-slate-600">Lokasi Produksi
                <input className={inp} value={lokasi} onChange={(e) => setLokasi(e.target.value)} placeholder="ROYAL-1" />
              </label>
              <label className="text-xs font-semibold text-slate-600">Kode Project
                <input className={inp} value={projectCode} onChange={(e) => setProjectCode(e.target.value)} placeholder="STD-CT.01/006" />
              </label>
              <label className="text-xs font-semibold text-slate-600">No. Revisi
                <input className={inp} value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="00" />
              </label>
              <div className="md:col-span-2 flex items-end gap-2">
                <button
                  type="button"
                  onClick={downloadSummaryCT}
                  disabled={busy || !sctArtikel || !sctLineName}
                  className="bg-green-600 hover:bg-green-700 disabled:bg-slate-300 text-white font-semibold rounded py-1.5 text-sm flex-1"
                >
                  {busy ? "Generating..." : "Download PDF"}
                </button>
                <button
                  type="button"
                  onClick={downloadSummaryCTExcel}
                  disabled={busy || !sctArtikel || !sctLineName}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold rounded py-1.5 text-sm flex-1"
                >
                  {busy ? "Generating..." : "Download Excel"}
                </button>
              </div>
            </div>

            {sctSelectedLine && (
              <div className="bg-blue-50 border border-blue-200 rounded p-2 text-xs">
                <b>Line:</b> {sctSelectedLine.name} - Branch Plant: {sctSelectedLine.branchPlant} - Kategori: {sctSelectedLine.category}
              </div>
            )}
            {signers.length === 0 && (
              <div className="mt-3 bg-amber-50 border border-amber-200 rounded p-2 text-xs text-amber-700">
                Belum ada signer. Klik <b>Kelola Signature</b> untuk daftar nama & jabatan.
              </div>
            )}
            {sctArtikel && sctLineOpts.length === 0 && (
              <div className="mt-3 bg-amber-50 border border-amber-200 rounded p-2 text-xs text-amber-700">
                Tidak ada line yang match dengan artikel <b>{sctArtikel}</b>. Tampilkan semua line sebagai fallback.
              </div>
            )}
          </div>

          {sctSelectedArticle && summaryCTRows.length > 0 && (
            <div className="bg-white rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-slate-700">Preview Formulir CT ({summaryCTRows.length} baris)</h3>
                <div className="text-xs text-slate-500">
                  {sctSelectedArticle.jenisProduk} - {sctSelectedArticle.brand} - {sctArtikel}
                </div>
              </div>
              <div className="overflow-auto max-h-[60vh] border rounded">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>
                      <th rowSpan={2} className="border px-2 py-1 text-left">AREA</th>
                      <th rowSpan={2} className="border px-2 py-1 text-left">PART COMPONENT</th>
                      <th rowSpan={2} className="border px-2 py-1 text-left">BP</th>
                      <th rowSpan={2} className="border px-2 py-1 text-left">WORK CENTER</th>
                      <th colSpan={SIZE_COLS.length} className="border px-2 py-1 text-center">CYCLE TIME (MENIT)</th>
                    </tr>
                    <tr>
                      {SIZE_COLS.map((s) => <th key={s} className="border px-2 py-1 text-center text-[10px]">{s}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {summaryCTRows.map((row, idx) => (
                      <tr key={idx} className="border-t hover:bg-slate-50">
                        <td className="border px-2 py-1 font-semibold">{row.area}</td>
                        <td className="border px-2 py-1 font-mono">{row.partComp || "-"}</td>
                        <td className="border px-2 py-1 font-mono">{row.bp}</td>
                        <td className="border px-2 py-1">{row.wcName}</td>
                        {row.sizeValues.map((val, i) => (
                          <td key={i} className={`border px-2 py-1 text-right font-mono ${val === 0 ? "bg-gray-400 text-white" : "text-amber-700 font-semibold"}`}>
                            {val.toFixed(1)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ====== SIGNATURE MODAL ====== */}
      {showSigModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowSigModal(false)}>
          <div className="bg-white rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-lg">Kelola Signature</h3>
              <button type="button" onClick={() => setShowSigModal(false)} className="text-slate-500 hover:text-slate-700 text-xl">✕</button>
            </div>

            <p className="text-xs text-slate-500 mb-4">
              Daftarkan nama, jabatan, dan tanda tangan digital. Data muncul di dropdown Formulir Cycle Time.
            </p>

            <div className="border rounded-lg p-4 mb-4 bg-slate-50">
              <h4 className="font-semibold text-sm mb-3">{editingSigner ? "Edit Signer" : "Tambah Signer Baru"}</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <label className="text-xs font-semibold text-slate-600">Nama Lengkap
                  <input className={inp} value={newSignerName} onChange={(e) => setNewSignerName(e.target.value)} placeholder="M Fazil Irhammi" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Jabatan / Bagian
                  <input className={inp} value={newSignerTitle} onChange={(e) => setNewSignerTitle(e.target.value)} placeholder="Product Engineering" />
                </label>
              </div>
              <label className="text-xs font-semibold text-slate-600 block mb-2">Tanda Tangan Digital (Image)
                <div className="flex items-center gap-3">
                  <input type="file" accept="image/*" onChange={handleSignatureUpload} className="text-xs" />
                  {newSignerSig && (
                    <div className="flex items-center gap-2">
                      <img src={newSignerSig} alt="preview" className="h-10 border rounded bg-white" />
                      <button type="button" onClick={() => setNewSignerSig("")} className="text-xs text-red-600">Hapus</button>
                    </div>
                  )}
                </div>
                <span className="text-[10px] text-slate-400">PNG/JPG, maks 500KB. Background transparan direkomendasikan.</span>
              </label>
              <div className="flex gap-2 mt-3">
                <button type="button" onClick={handleSaveSigner} className="bg-green-500 hover:bg-green-600 text-white rounded px-4 py-1.5 text-sm font-semibold">
                  {editingSigner ? "Update" : "Simpan"}
                </button>
                <button type="button" onClick={() => { setEditingSigner(null); setNewSignerName(""); setNewSignerTitle(""); setNewSignerSig(""); }} className="border rounded px-4 py-1.5 text-sm">
                  Reset Form
                </button>
              </div>
            </div>

            <div>
              <h4 className="font-semibold text-sm mb-2">Daftar Signer Terdaftar ({signers.length})</h4>
              {signers.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4">Belum ada signer terdaftar.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-auto">
                  {signers.map((s) => (
                    <div key={s.id} className="flex items-center justify-between bg-white border rounded px-3 py-2">
                      <div className="flex items-center gap-3 flex-1">
                        {s.signature ? (
                          <img src={s.signature} alt="sig" className="h-8 border rounded bg-white" />
                        ) : (
                          <div className="h-8 w-16 border rounded bg-slate-100 flex items-center justify-center text-[10px] text-slate-400">No TTD</div>
                        )}
                        <div>
                          <div className="text-sm font-semibold">{s.name}</div>
                          <div className="text-xs text-slate-500">{s.title}</div>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => handleEditSigner(s)} className="text-blue-600 hover:text-blue-700 text-xs font-semibold">Edit</button>
                        <button type="button" onClick={() => handleDeleteSigner(s.id)} className="text-red-600 hover:text-red-700 text-xs font-semibold">Hapus</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button type="button" onClick={() => setShowSigModal(false)} className="mt-4 w-full bg-slate-200 hover:bg-slate-300 rounded py-2 text-sm font-semibold">Tutup</button>
          </div>
        </div>
      )}
    </div>
  );
}