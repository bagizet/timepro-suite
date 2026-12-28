import { useEffect, useMemo, useState } from "react";
import { getAll, saveDoc, removeDoc } from "../services/db";
import { SIZES } from "../utils/calc";
import { usePageState } from "../context/PageStateContext";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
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

const STATUS_COLORS = {
  Draft: "bg-slate-100 text-slate-700",
  Active: "bg-blue-100 text-blue-700",
  Completed: "bg-green-100 text-green-700",
};

const fmt1 = (n) => {
  const num = Number(n);
  if (isNaN(num)) return "0";
  return num.toFixed(1);
};

export default function ProjectPlanning() {
  const [tab, setTab] = usePageState("pp.tab", "simulator");
  const [articles, setArticles] = useState([]);
  const [smv, setSmv] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [lines, setLines] = useState([]);
  const [projects, setProjects] = useState([]);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const [form, setForm] = useState(() => {
    const saved = localStorage.getItem("pp.form");
    return saved ? JSON.parse(saved) : {
      name: "", kat: "", jenis: "", brand: "", artikel: "",
      size: "200 x 160", lineName: "", qty: 1000,
      startDate: new Date().toISOString().split("T")[0],
      finishDate: "", shiftsPerDay: 1, effMinutes: 420,
      effectiveness: 85,
      workingDaysPerWeek: 6, lotSize: 100,
      status: "Draft", calculatedOps: 0,
    };
  });

  const [metrics, setMetrics] = useState({
    totalSMV: 0, taktTime: 0, minOperators: 0, dailyCapacity: 0,
    actualDays: 0, utilization: 0, feasibility: "—",
    calculatedFinishDate: "", dailyOutput: 0, totalLots: 0,
    bottleneckMachine: "", bottleneckSMV: 0, riskLevel: "Medium",
    linesNeeded: 1, machineBreakdown: [], effectiveTime: 0,
  });

  useEffect(() => {
    localStorage.setItem("pp.form", JSON.stringify(form));
  }, [form]);

  useEffect(() => {
    (async () => {
      setArticles(await getAll("articles"));
      setSmv(await getAll("smv"));
      setWcs(await getAll("workcenters"));
      setLines(await getAll("lines"));
      setProjects(await getAll("projects"));
    })();
  }, []);

  const jenisOpts = useMemo(() => [...new Set(articles.filter((a) => a.kategori === form.kat).map((a) => a.jenisProduk))], [articles, form.kat]);
  const brandOpts = useMemo(() => [...new Set(articles.filter((a) => a.jenisProduk === form.jenis).map((a) => a.brand))], [articles, form.jenis]);

  const lineOpts = useMemo(() => {
    if (!form.artikel) return lines;
    const normArt = form.artikel.toLowerCase();
    const normJenis = form.jenis.toLowerCase();
    let matched = lines.filter((l) => l.baseArticle?.toLowerCase() === normArt && l.jenisProduk?.toLowerCase() === normJenis);
    if (matched.length === 0) matched = lines.filter((l) => l.baseArticle?.toLowerCase() === normArt);
    if (matched.length === 0) matched = lines.filter((l) => l.jenisProduk?.toLowerCase() === normJenis);
    if (matched.length === 0) return lines;
    return matched;
  }, [lines, form.artikel, form.jenis]);

  const baseSMV = useMemo(() => {
    if (!form.artikel) return 0;
    const normArt = form.artikel.toLowerCase();
    const normSz = form.size.toLowerCase().replace(/\s*x\s*/gi, " x ");
    const total = smv
      .filter((r) => r.artikel.toLowerCase() === normArt && (r.size.toLowerCase().replace(/\s*x\s*/gi, " x ") === normSz || r.size === "SEMUA"))
      .reduce((sum, r) => sum + (r.smv || 0), 0);
    return Math.round(total * 100) / 100;
  }, [smv, form.artikel, form.size]);

  useEffect(() => {
    if (baseSMV === 0 || !form.qty || !form.startDate) {
      setMetrics({
        totalSMV: 0, taktTime: 0, minOperators: 0, dailyCapacity: 0,
        actualDays: 0, utilization: 0, feasibility: "—", calculatedFinishDate: "",
        dailyOutput: 0, totalLots: 0,
        bottleneckMachine: "", bottleneckSMV: 0, riskLevel: "Medium",
        linesNeeded: 1, machineBreakdown: [], effectiveTime: 0,
      });
      return;
    }

    const qty = Number(form.qty) || 0;
    const shifts = Number(form.shiftsPerDay) || 1;
    const eff = Number(form.effMinutes) || 420;
    const effectiveness = (Number(form.effectiveness) || 85) / 100;
    const workDaysRatio = (Number(form.workingDaysPerWeek) || 6) / 7;
    const lotSize = Number(form.lotSize) || 100;

    const start = new Date(form.startDate);
    const finish = form.finishDate ? new Date(form.finishDate) : null;
    const inputOps = Number(form.calculatedOps) || 0;

    let daysDiff = 0;
    let totalAvailableMinutes = 0;
    if (finish && finish > start) {
      daysDiff = Math.ceil((finish - start) / (1000 * 60 * 60 * 24));
      totalAvailableMinutes = daysDiff * workDaysRatio * shifts * eff * effectiveness;
    }

    const normArt = form.artikel.toLowerCase();
    const normSz = form.size.toLowerCase().replace(/\s*x\s*/gi, " x ");
    const articleSmv = smv.filter((r) =>
      r.artikel.toLowerCase() === normArt &&
      (r.size.toLowerCase().replace(/\s*x\s*/gi, " x ") === normSz || r.size === "SEMUA")
    );

    const wcMap = new Map();
    articleSmv.forEach((r) => {
      const wcId = r.wcId || "Unknown";
      if (!wcMap.has(wcId)) wcMap.set(wcId, { totalSMV: 0, elements: [] });
      wcMap.get(wcId).totalSMV += (r.smv || 0);
      wcMap.get(wcId).elements.push(r.element);
    });

    const machineList = [];
    wcMap.forEach((wcData, wcId) => {
      const wcObj = wcs.find((w) => w.id === wcId);
      const wcName = wcObj?.name || wcId;
      const operatorsRequired = Number(wcObj?.operatorsRequired) || 1;
      machineList.push({
        wcId, wcName,
        smv: Math.round(wcData.totalSMV * 100) / 100,
        operatorsRequired,
        elements: wcData.elements.length,
      });
    });
    machineList.sort((a, b) => b.smv - a.smv);

    const bottleneckMachine = machineList[0]?.wcName || "-";
    const bottleneckSMV = machineList[0]?.smv || 0;

    let takt = 0;
    let actualDays = daysDiff;
    let calculatedFinishDate = "";
    let minOperators = 0;

    if (totalAvailableMinutes > 0 && inputOps === 0) {
      takt = totalAvailableMinutes / qty;
      minOperators = Math.ceil(baseSMV / takt);
    } else if (inputOps > 0) {
      takt = baseSMV / inputOps;
      const totalRequiredMinutes = qty * takt;
      const minsPerDay = shifts * eff * effectiveness * workDaysRatio;
      actualDays = Math.ceil(totalRequiredMinutes / minsPerDay);
      const newFinish = new Date(start);
      newFinish.setDate(newFinish.getDate() + actualDays);
      calculatedFinishDate = newFinish.toISOString().split("T")[0];
      minOperators = inputOps;
    } else {
      setMetrics(prev => ({
        ...prev, totalSMV: baseSMV,
        bottleneckMachine, bottleneckSMV,
        machineBreakdown: [],
      }));
      return;
    }

    const machineBreakdown = machineList.map((m) => {
      const baseOps = Math.max(1, Math.ceil(m.smv / takt));
      const totalOpsForMachine = baseOps * m.operatorsRequired;
      return {
        ...m,
        baseOperators: baseOps,
        totalOperators: totalOpsForMachine,
      };
    });

    const calculatedTotalOps = machineBreakdown.reduce((sum, m) => sum + m.totalOperators, 0);
    const dailyCap = (shifts * eff * effectiveness) / takt;
    const dailyOutput = Math.floor(dailyCap);
    const totalLots = Math.ceil(qty / lotSize);
    const utilization = takt > 0 ? (baseSMV / (minOperators * takt)) * 100 : 0;

    let feasibility = "Hijau (Ideal)";
    let riskLevel = "Low";
    if (utilization > 95) { feasibility = "Merah (Overload)"; riskLevel = "High"; }
    else if (utilization > 85) { feasibility = "Kuning (Tight)"; riskLevel = "Medium"; }
    else if (utilization < 50 && utilization > 0) { feasibility = "Biru (Idle)"; riskLevel = "Low"; }

    setMetrics({
      totalSMV: baseSMV,
      taktTime: Math.round(takt * 10) / 10,
      minOperators: calculatedTotalOps,
      dailyCapacity: Math.round(dailyCap * 10) / 10,
      actualDays,
      utilization: Math.round(utilization * 10) / 10,
      feasibility,
      calculatedFinishDate,
      dailyOutput,
      totalLots,
      bottleneckMachine,
      bottleneckSMV,
      riskLevel,
      linesNeeded: 1,
      machineBreakdown,
      effectiveTime: Math.round(eff * effectiveness * 10) / 10,
    });
  }, [baseSMV, form.qty, form.startDate, form.finishDate, form.calculatedOps, form.shiftsPerDay, form.effMinutes, form.effectiveness, form.workingDaysPerWeek, form.lotSize, form.artikel, form.size, smv, wcs]);

  const handleSave = async () => {
    if (!form.name || !form.artikel || !form.lineName) return alert("Nama Project, Artikel, dan Line wajib diisi!");
    setBusy(true);
    try {
      const docId = editingId || `proj_${Date.now()}`;
      const dataToSave = { ...form, metrics, id: docId, updatedAt: new Date().toISOString() };
      await saveDoc("projects", docId, dataToSave);
      setProjects(await getAll("projects"));
      alert("Project tersimpan!");
      setEditingId(null);
      const newForm = { ...form, name: "", qty: 1000, finishDate: "", calculatedOps: 0 };
      setForm(newForm);
      localStorage.setItem("pp.form", JSON.stringify(newForm));
    } catch (e) {
      alert("Gagal save: " + e.message);
    }
    setBusy(false);
  };

  const handleDelete = async (id) => {
    if (!confirm("Hapus project ini?")) return;
    try {
      await removeDoc("projects", id);
      setProjects(await getAll("projects"));
    } catch (e) {
      alert("Gagal hapus: " + e.message);
    }
  };

  const handleEdit = (p) => {
    setEditingId(p.id);
    const newForm = {
      name: p.name, kat: p.kat || "", jenis: p.jenis || "", brand: p.brand || "",
      artikel: p.artikel, size: p.size, lineName: p.lineName, qty: p.qty,
      startDate: p.startDate, finishDate: p.finishDate || "",
      shiftsPerDay: p.shiftsPerDay, effMinutes: p.effMinutes,
      effectiveness: p.effectiveness || 85,
      workingDaysPerWeek: p.workingDaysPerWeek, lotSize: p.lotSize || 100,
      status: p.status, calculatedOps: p.metrics?.minOperators || 0,
    };
    setForm(newForm);
    localStorage.setItem("pp.form", JSON.stringify(newForm));
    setTab("simulator");
  };

  const handleReset = () => {
    const newForm = {
      name: "", kat: "", jenis: "", brand: "", artikel: "",
      size: "200 x 160", lineName: "", qty: 1000,
      startDate: new Date().toISOString().split("T")[0],
      finishDate: "", shiftsPerDay: 1, effMinutes: 420, effectiveness: 85,
      workingDaysPerWeek: 6, lotSize: 100, status: "Draft", calculatedOps: 0,
    };
    setForm(newForm);
    localStorage.setItem("pp.form", JSON.stringify(newForm));
    setEditingId(null);
  };

  // ====== PDF 1 HALAMAN A4 PORTRAIT - FIX FINAL ======
  const downloadPdf = async (p = form) => {
    setBusy(true);
    await new Promise(r => setTimeout(r, 50));
    try {
      const mx = p.metrics || metrics;
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pw = doc.internal.pageSize.getWidth(); // 210mm
      const ph = doc.internal.pageSize.getHeight(); // 297mm
      const m = 10; // margin
      const contentWidth = pw - 2 * m; // 190mm
      let y = m;

      // ====== HEADER (20mm) ======
      const logo = await loadLogo();
      if (logo) doc.addImage(logo, "PNG", m, y, 12, 12);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      doc.text("PROJECT PLANNING BLUEPRINT", m + 15, y + 5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      const nameLines = doc.splitTextToSize(p.name || "Unnamed Project", contentWidth - 15);
      doc.text(nameLines, m + 15, y + 10);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(`Status: ${p.status}`, pw - m, y + 5, { align: "right" });
      doc.text(new Date().toLocaleDateString("id-ID"), pw - m, y + 10, { align: "right" });
      y += 20;

      // ====== SECTION 1: PROJECT OVERVIEW (22mm) ======
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(m, y, contentWidth, 18, 1, 1, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(30, 41, 59);
      doc.text("PROJECT OVERVIEW", m + 2, y + 4);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      const finishStr = p.finishDate || mx.calculatedFinishDate || "-";
      
      const overviewLeft = [
        `Artikel: ${p.artikel} (${p.size})`,
        `Qty: ${Number(p.qty).toLocaleString()} pcs`,
        `Shift: ${p.shiftsPerDay}/hari (${p.effMinutes} mnt × ${p.effectiveness || 85}%)`
      ];
      const overviewRight = [
        `Line: ${p.lineName}`,
        `Periode: ${p.startDate} s/d ${finishStr}`,
        `Hari Kerja: ${p.workingDaysPerWeek} hari/minggu`
      ];
      
      overviewLeft.forEach((text, i) => {
        doc.text(text, m + 2, y + 8 + i * 3.5);
      });
      overviewRight.forEach((text, i) => {
        doc.text(text, pw / 2, y + 8 + i * 3.5);
      });
      y += 22;

      // ====== SECTION 2: KPI CARDS (16mm) ======
      const kpis = [
        { label: "Total SMV", value: `${fmt1(mx.totalSMV)} mnt` },
        { label: "Takt Time", value: `${fmt1(mx.taktTime)} mnt` },
        { label: "Total Ops", value: `${mx.minOperators} org` },
        { label: "Output/Hari", value: `${mx.dailyOutput} pcs` },
        { label: "Durasi", value: `${mx.actualDays} hari` },
        { label: "Total Lot", value: `${mx.totalLots} lot` },
      ];
      const cardW = (contentWidth - 10) / 6;
      kpis.forEach((kpi, i) => {
        const x = m + i * (cardW + 2);
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, y, cardW, 11, 1, 1, "FD");
        doc.setFont("helvetica", "normal");
        doc.setFontSize(5);
        doc.setTextColor(100, 116, 139);
        doc.text(kpi.label, x + cardW / 2, y + 4, { align: "center" });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(30, 41, 59);
        doc.text(kpi.value, x + cardW / 2, y + 9, { align: "center" });
      });
      y += 18;

      // ====== SECTION 3: EXECUTIVE SUMMARY (10mm) ======
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(30, 41, 59);
      doc.text("EXECUTIVE SUMMARY", m, y);
      y += 3;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      const summaryText = `Produksi ${Number(p.qty).toLocaleString()} unit ${p.artikel} dalam ${mx.actualDays} hari dengan ${mx.minOperators} operator. Takt: ${fmt1(mx.taktTime)} mnt, Utilisasi: ${fmt1(mx.utilization)}%, Target: ${mx.dailyOutput} pcs/hari. Bottleneck: ${mx.bottleneckMachine}. Status: ${mx.feasibility}.`;
      const summaryLines = doc.splitTextToSize(summaryText, contentWidth);
      doc.text(summaryLines, m, y);
      y += summaryLines.length * 2.5 + 4;

      // ====== SECTION 4: TIMELINE (12mm) ======
      const startDate = new Date(p.startDate);
      const finishDate = finishStr !== "-" ? new Date(finishStr) : null;
      if (finishDate && finishDate > startDate) {
        const totalDays = Math.ceil((finishDate - startDate) / (1000 * 60 * 60 * 24));
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.text("PRODUCTION TIMELINE", m, y);
        y += 3;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(5);
        const timelineData = [
          `Start: ${startDate.toLocaleDateString("id-ID")}`,
          `25%: ${new Date(startDate.getTime() + totalDays * 0.25 * 86400000).toLocaleDateString("id-ID")}`,
          `50%: ${new Date(startDate.getTime() + totalDays * 0.50 * 86400000).toLocaleDateString("id-ID")}`,
          `75%: ${new Date(startDate.getTime() + totalDays * 0.75 * 86400000).toLocaleDateString("id-ID")}`,
          `Finish: ${finishDate.toLocaleDateString("id-ID")}`
        ];
        timelineData.forEach((text, i) => {
          doc.text(text, m + i * 38, y);
        });
        y += 2.5;
        doc.setFillColor(226, 232, 240);
        doc.rect(m, y, contentWidth, 2, "F");
        doc.setFillColor(16, 185, 129);
        doc.rect(m, y, contentWidth, 2, "F");
        y += 8;
      }

      // ====== SECTION 5: MANPOWER CHART (32mm) ======
      if (mx.machineBreakdown.length > 0) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.text("MANPOWER PER MACHINE", m, y);
        y += 4;

        const maxOps = Math.max(...mx.machineBreakdown.map(mb => mb.totalOperators || 0), 1);
        const chartW = contentWidth;
        const chartH = 20;
        const barW = chartW / mx.machineBreakdown.length - 2;

        mx.machineBreakdown.forEach((mb, i) => {
          const x = m + i * (barW + 2);
          const barH = ((mb.totalOperators || 0) / maxOps) * chartH;
          const barY = y + chartH - barH;

          if (i === 0) doc.setFillColor(239, 68, 68);
          else doc.setFillColor(59, 130, 246);
          doc.rect(x, barY, barW, Math.max(barH, 1.5), "F");

          doc.setFont("helvetica", "bold");
          doc.setFontSize(5);
          doc.setTextColor(30, 41, 59);
          doc.text(`${mb.totalOperators}`, x + barW / 2, barY - 1, { align: "center" });
        });
        
        y += chartH + 2;
        
        // FIX: Label WC tidak terpotong - pakai wrap text
        mx.machineBreakdown.forEach((mb, i) => {
          const x = m + i * (barW + 2);
          const centerX = x + barW / 2;
          doc.setFont("helvetica", "normal");
          doc.setFontSize(4); // Lebih kecil
          doc.setTextColor(30, 41, 59);
          
          // Split nama jadi 2 baris jika perlu
          const words = mb.wcName.split(' ');
          if (words.length > 2) {
            const line1 = words.slice(0, Math.ceil(words.length / 2)).join(' ');
            const line2 = words.slice(Math.ceil(words.length / 2)).join(' ');
            doc.text(line1, centerX, y, { align: "center" });
            doc.text(line2, centerX, y + 2, { align: "center" });
            doc.text(`(${mb.operatorsRequired}/msn)`, centerX, y + 4, { align: "center" });
          } else {
            doc.text(mb.wcName, centerX, y, { align: "center" });
            doc.text(`(${mb.operatorsRequired}/msn)`, centerX, y + 2, { align: "center" });
          }
        });
        y += 8;

        doc.setFont("helvetica", "italic");
        doc.setFontSize(5);
        doc.text(`Bottleneck: ${mx.bottleneckMachine} (${fmt1(mx.bottleneckSMV)} mnt) | Total: ${mx.minOperators} org`, m, y);
        y += 5;
      }

      // ====== SECTION 6: MACHINE BREAKDOWN TABLE - SEJAJAR CHART (190mm) ======
      if (mx.machineBreakdown.length > 0) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        doc.text("MACHINE BREAKDOWN & LINE BALANCING", pw / 2, y, { align: "center" });
        y += 3.5;

        // FIX: Total width = 190mm (62+22+20+20+22+20 = 166mm → tambah 24mm)
        autoTable(doc, {
          startY: y,
          head: [["Machine / WC", "SMV", "Ops/Mesin", "Base Ops", "Total Ops", "Lines"]],
          body: mx.machineBreakdown.map((mb) => [
            mb.wcName,
            `${fmt1(mb.smv)} mnt`,
            `${mb.operatorsRequired}`,
            `${mb.baseOperators}`,
            `${mb.totalOperators}`,
            `${Math.max(1, Math.ceil(mb.totalOperators / 8))}`
          ]),
          theme: "grid",
          headStyles: { 
            fillColor: [30, 41, 59], 
            textColor: [255, 255, 255], 
            fontStyle: "bold", 
            fontSize: 5.5, 
            cellPadding: 2,
            halign: "center"
          },
          bodyStyles: { fontSize: 5.5, cellPadding: 2 },
          columnStyles: {
            0: { halign: "left", cellWidth: 86 },   // FIX: 62 → 86mm (+24mm)
            1: { halign: "center", cellWidth: 22 },
            2: { halign: "center", cellWidth: 20 },
            3: { halign: "center", cellWidth: 20 },
            4: { halign: "center", cellWidth: 22 },
            5: { halign: "center", cellWidth: 20 },
          },
          margin: { left: m, right: m },
        });
        y = doc.lastAutoTable.finalY + 6;
      }

      // ====== SECTION 7: RISK ASSESSMENT - SEJAJAR TABEL ======
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text("RISK ASSESSMENT", pw / 2, y, { align: "center" });
      y += 3.5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.5);

      const risks = [
        { risk: "Utilisasi > 90%", level: mx.utilization > 90 ? "HIGH" : "LOW", mitigation: "Tambah operator/line" },
        { risk: "Bottleneck di 1 Machine", level: "MEDIUM", mitigation: "Cross-training operator" },
        { risk: "Material delay", level: "MEDIUM", mitigation: "Buffer stock 2 hari" },
      ];

      // FIX: Total width = 190mm (62+28+100 = 190mm) ✅
      autoTable(doc, {
        startY: y,
        head: [["Risk Factor", "Level", "Mitigation"]],
        body: risks.map(r => [r.risk, r.level, r.mitigation]),
        theme: "grid",
        headStyles: { 
          fillColor: [30, 41, 59], 
          textColor: [255, 255, 255], 
          fontStyle: "bold", 
          fontSize: 5.5, 
          cellPadding: 2,
          halign: "center"
        },
        bodyStyles: { fontSize: 5.5, cellPadding: 2 },
        columnStyles: {
          0: { halign: "left", cellWidth: 62 },
          1: { halign: "center", cellWidth: 28 },
          2: { halign: "left", cellWidth: 100 },
        },
        margin: { left: m, right: m },
      });
      y = doc.lastAutoTable.finalY + 6;

      // ====== WATERMARK LOGO PE ======
      const logoPe = await loadLogoPe();
      if (logoPe) {
        doc.setGState(new doc.GState({ opacity: 0.04 }));
        doc.addImage(logoPe, "PNG", pw / 2 - 35, ph / 2 - 35, 70, 70);
        doc.setGState(new doc.GState({ opacity: 1 }));
      }

      // ====== FOOTER ======
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5);
      doc.setTextColor(148, 163, 184);
      doc.text(`Generated by TIMEPRO APP - Royal Corp PE | ${new Date().toLocaleString("id-ID")}`, pw / 2, ph - 5, { align: "center" });

      doc.save(`Blueprint_${p.name.replace(/\s/g, "_")}.pdf`);
    } catch (e) {
      console.error(e);
      alert("Gagal generate PDF: " + e.message);
    }
    setBusy(false);
  };

  return (
    <div>
      <h2 className="text-xl font-bold text-slate-800 mb-4"> Project Planning</h2>

      <div className="flex gap-2 mb-4 border-b border-slate-200">
        <button onClick={() => setTab("simulator")} className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "simulator" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600"}`}>
          Simulator
        </button>
        <button onClick={() => setTab("list")} className={`px-4 py-2 rounded-t text-sm font-semibold ${tab === "list" ? "bg-amber-500 text-slate-900 border-b-2 border-amber-500" : "bg-white border border-slate-300 text-slate-600"}`}>
          Daftar Project ({projects.length})
        </button>
      </div>

      {tab === "simulator" && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">Input Project</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
              <label className="text-xs font-semibold text-slate-600 col-span-2">Nama Project
                <input className={inp} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Orderan Hotel XYZ - 5000 pcs" />
              </label>
              <label className="text-xs font-semibold text-slate-600">Status
                <select className={inp} value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}>
                  <option value="Draft">Draft</option>
                  <option value="Active">Active</option>
                  <option value="Completed">Completed</option>
                </select>
              </label>
              <div className="flex items-end">
                <button onClick={handleReset} className="border rounded px-3 py-1.5 text-sm w-full">Reset</button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3 p-3 bg-slate-50 rounded border">
              <select className={inp} value={form.kat} onChange={e => setForm({ ...form, kat: e.target.value, jenis: "", brand: "", artikel: "" })}>
                <option value="">Kategori</option>
                {[...new Set(articles.map(a => a.kategori))].map(k => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={form.jenis} onChange={e => setForm({ ...form, jenis: e.target.value, brand: "", artikel: "" })} disabled={!form.kat}>
                <option value="">Jenis</option>{jenisOpts.map(k => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={form.brand} onChange={e => setForm({ ...form, brand: e.target.value, artikel: "" })} disabled={!form.jenis}>
                <option value="">Brand</option>{brandOpts.map(k => <option key={k}>{k}</option>)}
              </select>
              <select className={inp} value={form.artikel} onChange={e => setForm({ ...form, artikel: e.target.value, lineName: "" })} disabled={!form.brand}>
                <option value="">Artikel</option>
                {articles.filter(a => a.jenisProduk === form.jenis && a.brand === form.brand).map(a => <option key={a.id}>{a.namaArtikel}</option>)}
              </select>
              <select className={inp} value={form.size} onChange={e => setForm({ ...form, size: e.target.value })}>
                {SIZES.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
              <label className="text-xs font-semibold text-slate-600">Line Production
                <select className={inp} value={form.lineName} onChange={e => setForm({ ...form, lineName: e.target.value })} disabled={!form.artikel}>
                  <option value="">Pilih Line</option>
                  {lineOpts.map(l => <option key={l.id} value={l.name}>{l.name} ({l.branchPlant})</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Qty Order (pcs)
                <input type="number" className={inp} value={form.qty} onChange={e => setForm({ ...form, qty: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Lot Size (pcs)
                <input type="number" className={inp} value={form.lotSize} onChange={e => setForm({ ...form, lotSize: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Start Date
                <input type="date" className={inp} value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} />
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
              <label className="text-xs font-semibold text-slate-600">Finish Date
                <input type="date" className={inp} value={form.finishDate} onChange={e => setForm({ ...form, finishDate: e.target.value, calculatedOps: 0 })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Shift/Hari
                <input type="number" className={inp} value={form.shiftsPerDay} onChange={e => setForm({ ...form, shiftsPerDay: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Menit Efektif/Shift
                <input type="number" className={inp} value={form.effMinutes} onChange={e => setForm({ ...form, effMinutes: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Hari Kerja/Minggu
                <input type="number" className={inp} value={form.workingDaysPerWeek} onChange={e => setForm({ ...form, workingDaysPerWeek: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Efektivitas (%)
                <input type="number" className={inp} value={form.effectiveness} onChange={e => setForm({ ...form, effectiveness: e.target.value })} min="1" max="100" />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 mb-3">
              <label className="text-xs font-semibold text-slate-600">
                Operator (Auto-suggest: {metrics.minOperators > 0 ? `${metrics.minOperators} org` : "-"})
                <input
                  type="number"
                  className={inp}
                  value={form.calculatedOps}
                  onChange={e => setForm({ ...form, calculatedOps: e.target.value })}
                  placeholder="Kosongkan jika hitung dari Tanggal"
                />
              </label>
              {metrics.minOperators > 0 && (
                <p className="text-xs text-blue-600">
                  System merekomendasikan <b>{metrics.minOperators} operator</b> untuk meet deadline
                  {metrics.effectiveTime > 0 && <span> (Waktu efektif: <b>{fmt1(metrics.effectiveTime)} menit/shift</b>)</span>}
                </p>
              )}
            </div>

            <div className="flex gap-2 mt-4">
              <button onClick={handleSave} disabled={busy} className="bg-amber-500 hover:bg-amber-600 disabled:bg-slate-300 text-white font-bold rounded px-4 py-2 text-sm flex-1">
                {editingId ? "Update Project" : "Simpan Project"}
              </button>
              <button onClick={() => downloadPdf()} disabled={busy || !form.artikel} className="bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 text-white font-bold rounded px-4 py-2 text-sm flex-1">
                Download Blueprint PDF (1 Halaman)
              </button>
            </div>
          </div>

          {baseSMV > 0 && (
            <div className="bg-white rounded-xl p-4">
              <h3 className="font-bold text-slate-700 mb-3">Hasil Kalkulasi Real-Time</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Total SMV</div>
                  <div className="text-xl font-bold text-amber-600">{fmt1(metrics.totalSMV)} mnt</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Takt Time</div>
                  <div className="text-xl font-bold text-blue-600">{fmt1(metrics.taktTime)} mnt</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Total Operator</div>
                  <div className="text-xl font-bold text-slate-800">{metrics.minOperators} org</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Output/Hari</div>
                  <div className="text-xl font-bold text-green-600">{metrics.dailyOutput} pcs</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Durasi</div>
                  <div className="text-xl font-bold text-slate-800">{metrics.actualDays} hari</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Total Lot</div>
                  <div className="text-xl font-bold text-slate-800">{metrics.totalLots} lot</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Waktu Efektif/Shift</div>
                  <div className="text-xl font-bold text-indigo-600">{fmt1(metrics.effectiveTime)} mnt</div>
                </div>
                <div className="border rounded p-3 text-center bg-slate-50">
                  <div className="text-xs text-slate-500">Risk Level</div>
                  <div className={`text-xl font-bold ${metrics.riskLevel === "High" ? "text-red-600" : metrics.riskLevel === "Medium" ? "text-amber-600" : "text-green-600"}`}>{metrics.riskLevel}</div>
                </div>
              </div>

              {metrics.machineBreakdown.length > 0 && (
                <div className="mt-4 p-4 bg-slate-50 rounded border">
                  <h4 className="font-bold text-sm text-slate-700 mb-3"> Manpower Distribution per Machine</h4>
                  <div className="relative" style={{ height: '160px' }}>
                    <div className="absolute inset-0 flex items-end gap-2">
                      {metrics.machineBreakdown.map((m, i) => {
                        const allOps = metrics.machineBreakdown.map(x => x.totalOperators || 0);
                        const maxOps = Math.max(...allOps, 1);
                        const barHeightPx = Math.max(((m.totalOperators || 0) / maxOps) * 140, 20);
                        return (
                          <div key={m.wcId} className="flex-1 flex flex-col items-center justify-end" style={{ height: '100%' }}>
                            <div className="text-xs font-bold text-slate-700 mb-1">{m.totalOperators || 0} org</div>
                            <div
                              className={`w-full rounded-t ${i === 0 ? "bg-red-500" : "bg-blue-500"}`}
                              style={{ height: `${barHeightPx}px` }}
                            ></div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex gap-2 mt-2">
                    {metrics.machineBreakdown.map((m) => (
                      <div key={m.wcId} className="flex-1 text-center">
                        <div className="text-xs text-slate-600 truncate" title={m.wcName}>
                          {m.wcName}
                        </div>
                        <div className="text-[10px] text-slate-500">({m.operatorsRequired}/mesin)</div>
                      </div>
                    ))}
                  </div>
                  <div className="text-xs text-slate-600 mt-3">
                    <b>Bottleneck:</b> {metrics.bottleneckMachine} ({fmt1(metrics.bottleneckSMV)} mnt)
                  </div>
                </div>
              )}

              {metrics.machineBreakdown.length > 0 && (
                <div className="mt-4 p-4 bg-blue-50 rounded border">
                  <h4 className="font-bold text-sm text-blue-700 mb-3">Machine Breakdown & Line Balancing</h4>
                  <div className="overflow-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-blue-100">
                        <tr>
                          <th className="border px-2 py-1 text-left">Machine / WC</th>
                          <th className="border px-2 py-1 text-center">SMV</th>
                          <th className="border px-2 py-1 text-center">Ops/Mesin</th>
                          <th className="border px-2 py-1 text-center">Base Ops</th>
                          <th className="border px-2 py-1 text-center">Total Ops</th>
                          <th className="border px-2 py-1 text-center">Lines</th>
                        </tr>
                      </thead>
                      <tbody>
                        {metrics.machineBreakdown.map((m, i) => (
                          <tr key={m.wcId} className={i === 0 ? "bg-red-50" : ""}>
                            <td className="border px-2 py-1 font-semibold">{m.wcName}</td>
                            <td className="border px-2 py-1 text-center">{fmt1(m.smv)} mnt</td>
                            <td className="border px-2 py-1 text-center font-bold">{m.operatorsRequired}</td>
                            <td className="border px-2 py-1 text-center">{m.baseOperators}</td>
                            <td className="border px-2 py-1 text-center font-bold text-blue-600">{m.totalOperators} org</td>
                            <td className="border px-2 py-1 text-center font-bold text-purple-600">{Math.max(1, Math.ceil(m.totalOperators / 8))} line</td>
                          </tr>
                        ))}
                        <tr className="bg-slate-100 font-bold">
                          <td className="border px-2 py-1 text-left" colSpan="4">TOTAL</td>
                          <td className="border px-2 py-1 text-center text-blue-600">{metrics.minOperators} org</td>
                          <td className="border px-2 py-1 text-center text-slate-400">—</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-2 text-xs text-blue-800">
                    💡 <b>Formula:</b> Total Ops = ceil(SMV / Takt) × Ops/Mesin | Lines per WC = ceil(Total Ops / 8)
                  </div>
                </div>
              )}

              {metrics.bottleneckMachine && (
                <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded text-sm text-amber-800">
                  ⚠️ <b>Bottleneck:</b> {metrics.bottleneckMachine} (SMV: {fmt1(metrics.bottleneckSMV)} mnt, butuh {metrics.machineBreakdown[0]?.totalOperators || 0} org)
                </div>
              )}

              {metrics.calculatedFinishDate && (
                <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded text-sm text-blue-800">
                   Dengan <b>{form.calculatedOps} operator</b>, project selesai: <b>{metrics.calculatedFinishDate}</b>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "list" && (
        <div className="bg-white rounded-xl p-4">
          <h3 className="font-bold text-slate-700 mb-3">Daftar Project Tersimpan</h3>
          {projects.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">Belum ada project. Buat di tab Simulator.</p>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 sticky top-0">
                  <tr>
                    {["Nama Project", "Artikel", "Line", "Qty", "Periode", "Status", "Aksi"].map(h => <th key={h} className="text-left px-3 py-2">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {projects.map(p => (
                    <tr key={p.id} className="border-t hover:bg-slate-50">
                      <td className="px-3 py-2 font-semibold">{p.name}</td>
                      <td className="px-3 py-2">{p.artikel} ({p.size})</td>
                      <td className="px-3 py-2">{p.lineName}</td>
                      <td className="px-3 py-2">{Number(p.qty).toLocaleString()}</td>
                      <td className="px-3 py-2 text-xs">{p.startDate} <br /> s/d {p.finishDate || "-"}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-1 rounded text-xs font-bold ${STATUS_COLORS[p.status] || "bg-slate-100"}`}>{p.status}</span>
                      </td>
                      <td className="px-3 py-2 flex gap-2">
                        <button onClick={() => handleEdit(p)} className="text-blue-600 text-xs font-semibold">Edit</button>
                        <button onClick={() => downloadPdf(p)} className="text-purple-600 text-xs font-semibold">PDF</button>
                        <button onClick={() => handleDelete(p.id)} className="text-red-600 text-xs font-semibold">Hapus</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}