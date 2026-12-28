import { useEffect, useMemo, useState } from "react";
import { getAll, saveDoc } from "../services/db";
import { usePageState } from "../context/PageStateContext";
import PageHeader from "../components/PageHeader";
import * as XLSX from "xlsx";
import Papa from "papaparse";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const low = (s) => (s || "").toString().trim().toLowerCase();
const up = (s) => (s || "").toString().trim().toUpperCase();
const normSize = (s) => (s || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");
const linesOf = (t) => (t || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "");

const toMin = (t) => {
  if (!t) return null;
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + (m || 0);
};

const span = (a, b) => {
  const x = toMin(a), y = toMin(b);
  if (x == null || y == null) return 0;
  let d = y - x;
  if (d < 0) d += 24 * 60;
  return d;
};

const minToHour = (m) => (m / 60).toFixed(1);

export default function Efficiency() {
  const [tab, setTab] = usePageState("eff.tab", "input");
  const [articles, setArticles] = useState([]);
  const [smvData, setSmvData] = useState([]);
  const [logs, setLogs] = useState([]);
  const [lines, setLines] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [loadError, setLoadError] = useState("");

  const [inDate, setInDate] = useState(new Date().toISOString().slice(0, 10));
  const [inBranchPlant, setInBranchPlant] = useState("");
  const [inLine, setInLine] = useState("");
  const [inShift, setInShift] = useState("");
  const [inHC, setInHC] = useState(0);
  const [inHours, setInHours] = useState(8);
  const [inTargetPph, setInTargetPph] = useState(0);
  const [inTargetEff, setInTargetEff] = useState(85);
  const [inItems, setInItems] = useState([]);

  const [waktuMulai, setWaktuMulai] = useState("");
  const [waktuIstirahatMulai, setWaktuIstirahatMulai] = useState("");
  const [waktuIstirahatSelesai, setWaktuIstirahatSelesai] = useState("");
  const [waktuPulang, setWaktuPulang] = useState("");
  const [downtime, setDowntime] = useState(0);

  const [pasteKodeL0, setPasteKodeL0] = useState("");
  const [pasteArtikel, setPasteArtikel] = useState("");
  const [pasteSize, setPasteSize] = useState("");
  const [pasteQty, setPasteQty] = useState("");

  useEffect(() => {
    (async () => {
      try {
        console.log("[PPH] Starting data load...");
        const arts = await getAll("articles");
        console.log(`[PPH] Articles: ${arts.length}`);
        setArticles(arts);

        const smv = await getAll("smv");
        console.log(`[PPH] SMV rows: ${smv.length}`);
        setSmvData(smv);

        const logData = await getAll("prodLogs");
        console.log(`[PPH] Logs: ${logData.length}`);
        setLogs(logData);

        const wcData = await getAll("workcenters");
        console.log(`[PPH] WorkCenters: ${wcData.length}`);
        setWcs(wcData);

        const lineData = await getAll("lines");
        console.log(`[PPH] Lines: ${lineData.length}`);
        setLines(lineData);

        if (lineData.length === 0) {
          setLoadError("️ Collection 'lines' kosong. Setup di Master Data → Line Production dulu!");
        }
      } catch (err) {
        console.error("[PPH] Load error:", err);
        setLoadError(`Error loading data: ${err.message}`);
      }
    })();
  }, []);

  const activeConfig = useMemo(() => {
    if (!inLine) return null;
    const found = lines.find((l) => low(l.name) === low(inLine));
    console.log(`[PPH] activeConfig: inLine="${inLine}", found=`, found);
    return found;
  }, [inLine, lines]);

  const wcMap = useMemo(() => {
    return new Map(wcs.map((w) => [w.id, w]));
  }, [wcs]);

  const branchPlants = useMemo(() => {
    const set = new Set();
    wcs.forEach((w) => { if (w.branchPlant) set.add(up(w.branchPlant)); });
    lines.forEach((l) => { if (l.branchPlant) set.add(up(l.branchPlant)); });
    return [...set].sort();
  }, [wcs, lines]);

  const filteredLines = useMemo(() => {
    if (!inBranchPlant) return lines;
    return lines.filter((l) => up(l.branchPlant) === up(inBranchPlant));
  }, [inBranchPlant, lines]);

  const getSmv = (art, size, branchPlant) => {
    if (!art) return 0;
    const normArt = low(art);
    const normSz = normSize(size);
    const normBP = (branchPlant || "").toUpperCase();

    const relevantSmv = smvData.filter((x) => {
      const matchArt = low(x.artikel) === normArt;
      const matchSize = normSize(x.size) === normSz || x.size === "SEMUA";
      return matchArt && matchSize;
    });

    console.log(`[PPH] getSmv("${art}", "${size}", BP="${branchPlant}"): ${relevantSmv.length} matching rows`);

    if (normBP && relevantSmv.length > 0) {
      const smvForBP = relevantSmv.filter((x) => {
        const wc = wcMap.get(x.wcId);
        return wc && (wc.branchPlant || "").toUpperCase() === normBP;
      });
      console.log(`[PPH] getSmv filtered by BP ${normBP}: ${smvForBP.length} rows`);
      const total = smvForBP.reduce((sum, x) => sum + (x.smv || 0), 0);
      return Math.round(total * 1000) / 1000;
    }

    return Math.round(relevantSmv.reduce((s, x) => s + (x.smv || 0), 0) * 1000) / 1000;
  };

  useEffect(() => {
    if (waktuMulai && waktuPulang) {
      const total = span(waktuMulai, waktuPulang);
      const istirahat = span(waktuIstirahatMulai, waktuIstirahatSelesai);
      const effective = total - istirahat - (Number(downtime) || 0);
      if (effective > 0) setInHours(parseFloat(minToHour(effective)));
    }
  }, [waktuMulai, waktuPulang, waktuIstirahatMulai, waktuIstirahatSelesai, downtime]);

  useEffect(() => {
    setInLine("");
  }, [inBranchPlant]);

  useEffect(() => {
    if (activeConfig && activeConfig.branchPlant) {
      setInBranchPlant(up(activeConfig.branchPlant));
    }
  }, [activeConfig]);

  const parseKodeL0Full = (kode) => {
    const k = (kode || "").trim().toUpperCase().replace(/\s+/g, "");
    if (k.length < 10) {
      console.log(`[PPH] parseKodeL0Full: too short "${k}"`);
      return null;
    }

    const sizeMatch = k.match(/^(.+)[Ss](\d{6})$/);
    let sizePart = "";
    let codePart = "";

    if (sizeMatch) {
      codePart = sizeMatch[1];
      const sizeRaw = sizeMatch[2];
      sizePart = `${sizeRaw.slice(0, 3)} x ${sizeRaw.slice(3)}`;
    } else {
      const allDigits = k.replace(/[^0-9]/g, "");
      if (allDigits.length >= 6) {
        const sizeRaw = allDigits.slice(-6);
        sizePart = `${sizeRaw.slice(0, 3)} x ${sizeRaw.slice(3)}`;
        codePart = k.slice(0, k.length - 6);
      } else {
        codePart = k;
      }
    }

    console.log(`[PPH] parseKodeL0Full: k="${k}", codePart="${codePart}", sizePart="${sizePart}"`);

    let artikel = null;
    let matchedBaseCode = codePart;

    for (let len = codePart.length; len >= 6; len--) {
      const candidate = codePart.slice(0, len);
      const found = articles.find((a) => {
        const gc = (a.globalCode || "").trim().toUpperCase();
        if (!gc) return false;
        return gc === candidate || candidate.startsWith(gc) || gc.startsWith(candidate);
      });
      if (found) {
        artikel = found;
        matchedBaseCode = candidate;
        break;
      }
    }

    if (!artikel) {
      console.warn(`[PPH] Artikel tidak ditemukan untuk kode: ${k}, codePart: ${codePart}`);
      return null;
    }

    console.log(`[PPH] Resolved: ${k} → artikel=${artikel.namaArtikel}, size=${sizePart}, baseCode=${matchedBaseCode}`);
    return {
      article: artikel.namaArtikel,
      size: sizePart,
      baseCode: matchedBaseCode,
      category: artikel.kategori,
    };
  };

  const parsePaste = () => {
    console.log("[PPH] parsePaste called");
    const kodes = linesOf(pasteKodeL0);
    const arts = linesOf(pasteArtikel);
    const sizes = linesOf(pasteSize);
    const qtys = linesOf(pasteQty);

    console.log(`[PPH] Parsed: ${kodes.length} kodes, ${arts.length} arts, ${sizes.length} sizes, ${qtys.length} qtys`);

    if (kodes.length > 0) {
      if (qtys.length && qtys.length !== kodes.length && qtys.length !== 1) {
        return alert(`Baris tidak cocok: Kode ${kodes.length} vs Qty ${qtys.length}.`);
      }
      const qArr = qtys.length === kodes.length ? qtys : qtys.length === 1 ? kodes.map(() => qtys[0]) : kodes.map(() => "");
      const newItems = [];
      const unresolved = [];

      const branchPlant = up(inBranchPlant) || activeConfig?.branchPlant || "";
      const baseSmv = activeConfig?.baseSmv || 0;

      console.log(`[PPH] Using branchPlant="${branchPlant}", baseSmv=${baseSmv}`);

      kodes.forEach((kode, i) => {
        console.log(`[PPH] Processing kode: "${kode}"`);
        const parsed = parseKodeL0Full(kode);
        const qty = parseFloat(String(qArr[i]).replace(",", "."));

        if (!parsed) {
          unresolved.push(kode);
          return;
        }
        if (isNaN(qty) || qty <= 0) {
          console.log(`[PPH] Skipping invalid qty: ${qty}`);
          return;
        }

        const smv = getSmv(parsed.article, parsed.size, branchPlant);
        const eu = baseSmv > 0 ? (qty * smv) / baseSmv : 0;

        console.log(`[PPH] Item: article=${parsed.article}, size=${parsed.size}, qty=${qty}, smv=${smv}, eu=${eu}`);

        newItems.push({
          article: parsed.article,
          size: parsed.size,
          qty,
          smv,
          eu,
          category: parsed.category,
          baseCode: parsed.baseCode,
        });
      });

      if (newItems.length === 0 && unresolved.length > 0) {
        return alert(`Tidak ada kode yang bisa di-resolve.\n\nKode tidak dikenal:\n${unresolved.slice(0, 5).join("\n")}\n\nPastikan globalCode artikel match dengan bagian awal kode.`);
      }

      setInItems([...inItems, ...newItems]);
      setPasteKodeL0("");
      setPasteArtikel("");
      setPasteSize("");
      setPasteQty("");

      if (unresolved.length > 0) {
        alert(`✅ ${newItems.length} baris ditambahkan.\n️ ${unresolved.length} kode tidak dikenali.`);
      } else {
        alert(`✅ ${newItems.length} baris berhasil di-resolve.`);
      }
      return;
    }

    if (!arts.length) return alert("Isi minimal kolom 'Kode Level 0 Full' atau 'Artikel'!");

    if (sizes.length && sizes.length !== arts.length && sizes.length !== 1) {
      return alert(`Baris tidak cocok: Artikel ${arts.length} vs Size ${sizes.length}.`);
    }
    if (qtys.length && qtys.length !== arts.length && qtys.length !== 1) {
      return alert(`Baris tidak cocok: Artikel ${arts.length} vs Qty ${qtys.length}.`);
    }

    const zip = (arr) => arr.length === arts.length ? arr : arr.length === 1 ? arts.map(() => arr[0]) : arts.map((_, i) => arr[i] ?? "");
    const sArr = zip(sizes), qArr = zip(qtys);
    const newItems = [];
    const branchPlant = up(inBranchPlant) || activeConfig?.branchPlant || "";
    const baseSmv = activeConfig?.baseSmv || 0;

    arts.forEach((art, i) => {
      const size = sArr[i] || "";
      const qty = parseFloat(String(qArr[i]).replace(",", "."));
      if (!art || isNaN(qty) || qty <= 0) return;

      const smv = getSmv(art, size, branchPlant);
      const eu = baseSmv > 0 ? (qty * smv) / baseSmv : 0;
      const artikelObj = articles.find((a) => low(a.namaArtikel) === low(art));

      newItems.push({
        article: artikelObj?.namaArtikel || art,
        size,
        qty,
        smv,
        eu,
        category: artikelObj?.kategori || "",
      });
    });

    if (newItems.length === 0) return alert("Tidak ada baris valid.");

    setInItems([...inItems, ...newItems]);
    setPasteArtikel("");
    setPasteSize("");
    setPasteQty("");
    alert(`✅ ${newItems.length} baris ditambahkan.`);
  };

  const processExcelRows = (dataRows) => {
    const get = (r, ...ks) => {
      for (const k of ks) {
        const key = Object.keys(r).find((x) => x.toLowerCase().replace(/[^a-z0-9]/g, "") === k.toLowerCase().replace(/[^a-z0-9]/g, ""));
        if (key && String(r[key] ?? "").trim() !== "") return String(r[key]).trim();
      }
      return "";
    };

    const newItems = [];
    const unresolved = [];
    const branchPlant = up(inBranchPlant) || activeConfig?.branchPlant || "";
    const baseSmv = activeConfig?.baseSmv || 0;

    dataRows.forEach((r) => {
      const kodeL0 = get(r, "kode_l0_full", "kodel0full", "kodelevel0", "kode");
      if (kodeL0) {
        const parsed = parseKodeL0Full(kodeL0);
        const qtyRaw = get(r, "qty", "quantity", "jumlah", "output");
        const qty = parseFloat(String(qtyRaw).replace(",", "."));
        if (!parsed) { unresolved.push(kodeL0); return; }
        if (isNaN(qty) || qty <= 0) return;

        const smv = getSmv(parsed.article, parsed.size, branchPlant);
        const eu = baseSmv > 0 ? (qty * smv) / baseSmv : 0;
        newItems.push({
          article: parsed.article,
          size: parsed.size,
          qty,
          smv,
          eu,
          category: parsed.category,
          baseCode: parsed.baseCode,
        });
      } else {
        const art = get(r, "artikel", "article", "namaartikel", "nama_artikel");
        const size = get(r, "size", "ukuran");
        const qtyRaw = get(r, "qty", "quantity", "jumlah", "output");
        const qty = parseFloat(String(qtyRaw).replace(",", "."));
        if (!art || isNaN(qty) || qty <= 0) return;

        const smv = getSmv(art, size, branchPlant);
        const eu = baseSmv > 0 ? (qty * smv) / baseSmv : 0;
        const artikelObj = articles.find((a) => low(a.namaArtikel) === low(art));

        newItems.push({
          article: artikelObj?.namaArtikel || art,
          size,
          qty,
          smv,
          eu,
          category: artikelObj?.kategori || "",
        });
      }
    });

    if (newItems.length === 0 && unresolved.length > 0) {
      return alert(`Tidak ada baris valid. Kode tidak dikenali:\n${unresolved.slice(0, 5).join("\n")}`);
    }

    setInItems([...inItems, ...newItems]);
    if (unresolved.length > 0) {
      alert(`✅ ${newItems.length} baris ditambahkan.\n⚠️ ${unresolved.length} kode tidak dikenali.`);
    } else {
      alert(`✅ ${newItems.length} baris ditambahkan dari Excel.`);
    }
  };

  const onExcelFile = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const ext = f.name.split(".").pop().toLowerCase();
    if (ext === "csv") {
      Papa.parse(f, { header: true, skipEmptyLines: true, complete: (res) => processExcelRows(res.data) });
    } else if (ext === "xlsx" || ext === "xls") {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const wb = XLSX.read(new Uint8Array(ev.target.result), { type: "array" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet);
        processExcelRows(rows);
      };
      reader.readAsArrayBuffer(f);
    } else {
      alert("Format tidak didukung. Gunakan .xlsx, .xls, atau .csv");
    }
    e.target.value = "";
  };

  const addItemManual = () => setInItems([...inItems, { article: "", size: "", qty: 0, smv: 0, eu: 0 }]);

  const updateItem = (idx, field, val) => {
    const n = [...inItems];
    n[idx][field] = val;
    if (field === "article" || field === "size") {
      const branchPlant = up(inBranchPlant) || activeConfig?.branchPlant || "";
      const smv = getSmv(n[idx].article, n[idx].size, branchPlant);
      n[idx].smv = smv;
      const baseSmv = activeConfig?.baseSmv || 0;
      n[idx].eu = baseSmv > 0 ? (n[idx].qty * smv) / baseSmv : 0;
    }
    if (field === "qty") {
      const baseSmv = activeConfig?.baseSmv || 0;
      n[idx].eu = baseSmv > 0 ? (val * n[idx].smv) / baseSmv : 0;
    }
    setInItems(n);
  };

  const removeItem = (idx) => setInItems(inItems.filter((_, i) => i !== idx));

  const totalEU = inItems.reduce((s, i) => s + (i.eu || 0), 0);
  const totalStdMin = inItems.reduce((s, i) => s + (i.qty * i.smv || 0), 0);
  const totalManHours = inHC * inHours;
  const pphAktual = totalManHours > 0 ? totalEU / totalManHours : 0;
  const effAktual = totalManHours > 0 ? (totalStdMin / (totalManHours * 60)) * 100 : 0;

  const saveLog = async () => {
    if (!inLine || inItems.length === 0) return alert("Pilih Line dan isi minimal 1 output!");
    if (!activeConfig) return alert("Line tidak valid atau belum dikonfigurasi di Master Data!");
    if (!activeConfig.baseSmv || activeConfig.baseSmv === 0) {
      return alert(`Base SMV untuk Line ${inLine} = 0. Setup Base Product di Master Data > Line Production!`);
    }

    const log = {
      id: `${inDate}__${inLine}__${inShift}`,
      date: inDate,
      line: inLine,
      branchPlant: up(inBranchPlant) || activeConfig.branchPlant,
      shift: inShift,
      hcActual: Number(inHC),
      effHours: Number(inHours),
      waktuMulai,
      waktuIstirahatMulai,
      waktuIstirahatSelesai,
      waktuPulang,
      downtime: Number(downtime) || 0,
      category: activeConfig.category,
      baseSmv: activeConfig.baseSmv,
      baseArticle: activeConfig.baseArticle,
      items: inItems,
      totalEU,
      totalStdMin,
      pph: pphAktual,
      efficiency: effAktual,
      targetPph: Number(inTargetPph) || 0,
      targetEff: Number(inTargetEff) || 85,
      createdAt: new Date().toISOString(),
    };

    await saveDoc("prodLogs", log.id, log);
    setLogs([...logs.filter((l) => l.id !== log.id), log]);
    alert("Log Produksi Tersimpan!");
    setInItems([]);
  };

  const sortedLogs = [...logs].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div>
      <PageHeader
        icon="📈"
        title="Produktivitas & PPH (Equivalent Units)"
        tabs={[
          { id: "input", label: "Input Harian", active: tab === "input", onClick: () => setTab("input") },
          { id: "history", label: "Riwayat", active: tab === "history", onClick: () => setTab("history") },
        ]}
      />

      {tab === "input" && (
        <div className="space-y-4">
          {loadError && (
            <div className="bg-red-50 border border-red-300 rounded p-3 text-sm text-red-700">
              {loadError}
            </div>
          )}

          <div className="bg-white rounded-xl p-4 grid grid-cols-2 md:grid-cols-7 gap-3">
            <label className="text-xs font-semibold text-slate-600">Tanggal
              <input type="date" className={inp} value={inDate} onChange={(e) => setInDate(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-600">Branch Plant
              <select className={inp} value={inBranchPlant} onChange={(e) => setInBranchPlant(e.target.value)}>
                <option value="">— Pilih BP —</option>
                {branchPlants.map((bp) => (
                  <option key={bp} value={bp}>{bp}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Line Produksi (ketik manual)
              <input className={inp} value={inLine} onChange={(e) => setInLine(e.target.value)} list="line-list" placeholder="Ketik nama line..." />
              <datalist id="line-list">
                {filteredLines.map((l) => (
                  <option key={l.id} value={l.name}>
                    {l.name} ({l.branchPlant})
                  </option>
                ))}
              </datalist>
            </label>
            <label className="text-xs font-semibold text-slate-600">Shift
              <input className={inp} value={inShift} onChange={(e) => setInShift(e.target.value)} placeholder="mis. 1, 2, 3" />
            </label>
            <label className="text-xs font-semibold text-slate-600">HC Aktual (Orang)
              <input type="number" className={inp} value={inHC} onChange={(e) => setInHC(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-600">Jam Efektif (auto)
              <input type="number" step="0.1" className={inp} value={inHours} onChange={(e) => setInHours(parseFloat(e.target.value) || 0)} />
            </label>
            <label className="text-xs font-semibold text-slate-600">Target PPH (EU/Jam)
              <input type="text" inputMode="decimal" className={inp} value={inTargetPph === 0 ? "" : String(inTargetPph)} onChange={(e) => {
                const raw = e.target.value.replace(",", ".");
                if (raw === "" || raw === "-") { setInTargetPph(0); return; }
                const num = parseFloat(raw);
                if (!isNaN(num)) setInTargetPph(num);
              }} placeholder="mis. 4" />
            </label>
          </div>

          {activeConfig && (
            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs">
              <b>Line: {activeConfig.name}</b> · Branch Plant: {activeConfig.branchPlant} · Kategori: {activeConfig.category} · Base: {activeConfig.baseArticle} ({activeConfig.baseSize}) · SMV: {activeConfig.baseSmv} mnt
            </div>
          )}
          {!activeConfig && inLine && (
            <div className="bg-amber-50 border border-amber-300 rounded p-3 text-sm text-amber-700">
              Line <b>{inLine}</b> belum dikonfigurasi. Buka <b>Master Data → Line Production</b> untuk setup Base Product.
            </div>
          )}

          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-3">⏰ Waktu Kerja</h3>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <label className="text-xs font-semibold text-slate-600">Mulai Kerja
                <input type="time" className={inp} value={waktuMulai} onChange={(e) => setWaktuMulai(e.target.value)} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Istirahat Mulai
                <input type="time" className={inp} value={waktuIstirahatMulai} onChange={(e) => setWaktuIstirahatMulai(e.target.value)} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Istirahat Selesai
                <input type="time" className={inp} value={waktuIstirahatSelesai} onChange={(e) => setWaktuIstirahatSelesai(e.target.value)} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Pulang Kerja
                <input type="time" className={inp} value={waktuPulang} onChange={(e) => setWaktuPulang(e.target.value)} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Downtime (menit)
                <input type="number" className={inp} value={downtime} onChange={(e) => setDowntime(e.target.value)} placeholder="0" />
              </label>
            </div>
            <p className="text-xs text-slate-500 mt-2">Jam Efektif = (Pulang − Mulai) − Istirahat − Downtime. Otomatis terhitung.</p>
          </div>

          <div className="bg-white rounded-xl p-4">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-700">Output Produksi (Equivalent Units)</h3>
              <button onClick={addItemManual} className="bg-blue-500 text-white rounded px-3 py-1 text-xs">+ Tambah Manual</button>
            </div>

            <div className="mb-4 p-3 bg-purple-50 border border-purple-200 rounded">
              <div className="flex justify-between items-center mb-2">
                <h4 className="font-bold text-purple-700 text-sm">Bulk Paste</h4>
                <label className="bg-blue-500 hover:bg-blue-600 text-white rounded px-3 py-1 text-xs cursor-pointer font-semibold">
                  Import Excel
                  <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onExcelFile} />
                </label>
              </div>
              <p className="text-xs text-purple-600 mb-2">
                <b>Mode A:</b> paste kolom Kode Level 0 Full → artikel & size auto-resolve.<br />
                <b>Mode B:</b> paste Artikel + Size + Qty manual.<br />
                SMV dihitung otomatis per Branch Plant: <b>{up(inBranchPlant) || activeConfig?.branchPlant || "—"}</b><br />
                Terdeteksi: <b>{linesOf(pasteKodeL0).length}</b> kode · <b>{linesOf(pasteArtikel).length}</b> artikel · <b>{linesOf(pasteQty).length}</b> qty.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                <label className="text-xs font-semibold text-slate-600 md:col-span-2">Kode Level 0 Full
                  <textarea rows={5} className={inp + " font-mono text-xs"} value={pasteKodeL0} onChange={(e) => setPasteKodeL0(e.target.value)} placeholder={"KME001700011564S200120"} />
                </label>
                <label className="text-xs font-semibold text-slate-600">Artikel (fallback)
                  <textarea rows={5} className={inp} value={pasteArtikel} onChange={(e) => setPasteArtikel(e.target.value)} />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  <span>Size (fallback)</span>
                  <textarea rows={2} className={inp} value={pasteSize} onChange={(e) => setPasteSize(e.target.value)} placeholder={"200 x 100"} />
                  <span className="block mt-1 text-[10px] text-slate-400">Qty ↓</span>
                  <textarea rows={2} className={inp} value={pasteQty} onChange={(e) => setPasteQty(e.target.value)} placeholder={"10"} />
                </label>
              </div>
              <button onClick={parsePaste} className="mt-2 bg-purple-600 hover:bg-purple-700 text-white rounded px-4 py-1 text-xs font-semibold">Proses Paste</button>
            </div>

            <div className="overflow-auto max-h-96 border rounded mb-4">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 sticky top-0">
                  <tr>{["Artikel", "Size", "Qty", "SMV (per BP)", "EU", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {inItems.map((item, idx) => (
                    <tr key={idx} className="border-t hover:bg-slate-50">
                      <td className="px-2 py-1">
                        <input className={inp + " bg-white"} value={item.article} onChange={(e) => updateItem(idx, "article", e.target.value)} />
                      </td>
                      <td className="px-2 py-1">
                        <input className={inp + " bg-white"} value={item.size} onChange={(e) => updateItem(idx, "size", e.target.value)} />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          className={inp + " bg-white no-spinner"}
                          value={item.qty}
                          onChange={(e) => {
                            const raw = e.target.value.replace(",", ".");
                            const val = parseFloat(raw);
                            updateItem(idx, "qty", isNaN(val) ? 0 : val);
                          }}
                        />
                      </td>
                      <td className="px-3 py-1.5 text-slate-500 font-mono">{item.smv}</td>
                      <td className="px-3 py-1.5 font-bold text-purple-700">{item.eu.toFixed(2)}</td>
                      <td className="px-2 py-1">
                        <button onClick={() => removeItem(idx)} className="text-red-500 hover:text-red-700 text-xs font-semibold">Hapus</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
              <div className="text-center">
                <div className="text-xs text-slate-500">Total EU</div>
                <div className="text-xl font-bold text-purple-700">{totalEU.toFixed(2)}</div>
              </div>
              <div className="text-center">
                <div className="text-xs text-slate-500">Total Std Menit</div>
                <div className="text-xl font-bold text-slate-700">{totalStdMin.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-xs text-slate-500">Total Man-Hours</div>
                <div className="text-xl font-bold text-slate-700">{totalManHours}</div>
              </div>
              <div className="text-center">
                <div className="text-xs text-slate-500">PPH Aktual</div>
                <div className={`text-xl font-bold ${pphAktual >= (Number(inTargetPph) || 0) ? "text-green-600" : "text-red-600"}`}>
                  {pphAktual.toFixed(2)}
                </div>
              </div>
              <div className="text-center">
                <div className="text-xs text-slate-500">Efisiensi %</div>
                <div className={`text-xl font-bold ${effAktual >= (Number(inTargetEff) || 85) ? "text-green-600" : "text-red-600"}`}>
                  {effAktual.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-400 mt-1">
                  (Std Menit ÷ Man-Hours×60)
                </div>
              </div>
            </div>

            <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded text-xs">
              <b>Cara Baca Efisiensi:</b>
              <ul className="list-disc ml-5 mt-1 space-y-0.5">
                <li><b>100%</b> = Tim bekerja tepat sesuai standar SMV</li>
                <li><b>&gt; 100%</b> = Tim lebih cepat dari standar (bisa bagus, bisa juga Base SMV Line terlalu kecil)</li>
                <li><b>&lt; 100%</b> = Tim lebih lambat dari standar (perlu improvement)</li>
                <li><b>Target PPH</b> = target output per jam per orang (terpisah dari efisiensi)</li>
              </ul>
              <p className="mt-2 text-amber-700">
                Jika efisiensi konsisten &gt; 120%, cek <b>Base SMV di Master Data → Line Production</b> — kemungkinan angkanya terlalu kecil (harusnya total SMV semua elemen di Branch Plant, bukan 1 elemen).
              </p>
            </div>

            <button
              onClick={saveLog}
              disabled={!activeConfig || inItems.length === 0}
              className="mt-4 w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-900 font-bold rounded py-2"
            >
               Simpan Log Produksi
            </button>
          </div>
        </div>
      )}

      {tab === "history" && (
        <div className="bg-white rounded-xl p-4">
          <h3 className="font-bold text-slate-700 mb-3"> Riwayat Produksi Harian</h3>
          <div className="overflow-auto max-h-[60vh] border rounded">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0">
                <tr>{["Tanggal", "Line", "Branch Plant", "Shift", "HC", "Jam", "Total EU", "PPH", "Target PPH", "Efisiensi", "Status"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {sortedLogs.map((l) => (
                  <tr key={l.id} className="border-t">
                    <td className="px-3 py-1.5">{l.date}</td>
                    <td className="px-3 py-1.5 font-semibold">{l.line}</td>
                    <td className="px-3 py-1.5 text-xs">{l.branchPlant || "—"}</td>
                    <td className="px-3 py-1.5">{l.shift}</td>
                    <td className="px-3 py-1.5">{l.hcActual}</td>
                    <td className="px-3 py-1.5">{l.effHours}</td>
                    <td className="px-3 py-1.5">{l.totalEU.toFixed(1)}</td>
                    <td className="px-3 py-1.5 font-bold">{l.pph.toFixed(2)}</td>
                    <td className="px-3 py-1.5 text-slate-500">{l.targetPph}</td>
                    <td className="px-3 py-1.5 font-bold">{l.efficiency.toFixed(1)}%</td>
                    <td className="px-3 py-1.5">
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold ${l.efficiency >= l.targetEff ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                        {l.efficiency >= l.targetEff ? "CAPAI" : "KURANG"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <style>{`.no-spinner::-webkit-outer-spin-button, .no-spinner::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; } .no-spinner[type=text] { -moz-appearance: textfield; }`}</style>
    </div>
  );
}