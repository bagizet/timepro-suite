import { useEffect, useRef, useState } from "react";
import { getAll, saveDoc } from "../services/db";
import { useAuth } from "../context/AuthContext";
import { ALLOWANCE_DEFAULTS, SIZES, avgOT, basicTime, calcSMV, outputPerHour, round3 } from "../utils/calc";

const inp = "w-full border border-slate-300 rounded px-2 py-2 text-sm";

export default function Stopwatch() {
  const { user } = useAuth();
  const [articles, setArticles] = useState([]);
  const [smv, setSmv] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [artikel, setArtikel] = useState("");
  const [size, setSize] = useState("200 x 160");
  const [allowType, setAllowType] = useState("WC");
  const [stopwatches, setStopwatches] = useState([{ id: 1, element: "", wcId: "", running: false, elapsed: 0, cycles: [], start: 0 }]);
  const nextId = useRef(2);

  useEffect(() => {
    (async () => {
      setArticles(await getAll("articles"));
      setSmv(await getAll("smv"));
      setWcs((await getAll("workcenters")).filter((w) => w.active));
    })();
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setStopwatches(prev => prev.map(sw => {
        if (sw.running) {
          return { ...sw, elapsed: (Date.now() - sw.start) / 60000 };
        }
        return sw;
      }));
    }, 100);
    return () => clearInterval(interval);
  }, []);

  const elementOpts = artikel ? [...new Set(smv.filter((r) => r.artikel === artikel).map((r) => r.element))].sort() : [];

  const addStopwatch = () => {
    setStopwatches([...stopwatches, { id: nextId.current++, element: "", wcId: "", running: false, elapsed: 0, cycles: [], start: 0 }]);
  };

  const removeStopwatch = (id) => {
    if (stopwatches.length > 1) {
      setStopwatches(stopwatches.filter(sw => sw.id !== id));
    }
  };

  const updateStopwatch = (id, updates) => {
    setStopwatches(stopwatches.map(sw => sw.id === id ? { ...sw, ...updates } : sw));
  };

  const toggleTimer = (id) => {
    const sw = stopwatches.find(s => s.id === id);
    if (sw.running) {
      const elapsed = (Date.now() - sw.start) / 60000;
      updateStopwatch(id, { running: false, cycles: [...sw.cycles, round3(elapsed)] });
    } else {
      updateStopwatch(id, { running: true, start: Date.now() });
    }
  };

  const resetTimer = (id) => {
    updateStopwatch(id, { running: false, elapsed: 0, cycles: [], start: 0 });
  };

  const saveAll = async () => {
    const a = articles.find((x) => x.namaArtikel === artikel);
    if (!a) return alert("Pilih artikel!");
    
    const valid = stopwatches.filter(sw => sw.element && sw.cycles.length > 0);
    if (valid.length === 0) return alert("Minimal 1 stopwatch dengan elemen & cycle!");

    const allow = (ALLOWANCE_DEFAULTS.find((x) => x.id === allowType) || { pct: 12 }).pct;
    const wc = wcs.find((w) => w.id === valid[0].wcId);
    const finalAllow = allowType === "WC" ? (wc?.allowance ?? 10) : allow;

    for (const sw of valid) {
      const ot = round3(avgOT(sw.cycles));
      const bt = round3(basicTime(ot, 100));
      const smvVal = round3(calcSMV(bt, finalAllow));
      const row = {
        kategori: a.kategori, jenisProduk: a.jenisProduk, brand: a.brand, artikel, globalCode: a.globalCode,
        size, element: sw.element.trim(), pic: a.pic || user.name, wcId: sw.wcId, cycles: sw.cycles, rating: 100,
        allowanceType: allowType, allowance: finalAllow, ot, bt, smv: smvVal,
        output: round3(outputPerHour(smvVal)), source: "MEASURED", updatedAt: new Date().toISOString(),
      };
      row.docId = `${row.jenisProduk}|${row.brand}|${row.artikel}|${row.size}|${row.element}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
      await saveDoc("smv", row.docId, row);
    }

    alert(`✅ ${valid.length} time study tersimpan!`);
    setSmv(await getAll("smv"));
    setStopwatches([{ id: 1, element: "", wcId: "", running: false, elapsed: 0, cycles: [], start: 0 }]);
  };

  return (
    <div className="max-w-4xl mx-auto bg-white rounded-xl p-6">
      <h2 className="text-xl font-bold text-slate-800 mb-4">Multi-Stopwatch Mobile</h2>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
        <select className={inp} value={artikel} onChange={(e) => setArtikel(e.target.value)}>
          <option value="">— Pilih Artikel —</option>
          {articles.filter((a) => a.status === "ACTIVE").map((a) => <option key={a.id}>{a.namaArtikel}</option>)}
        </select>
        <select className={inp} value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select>
        <select className={inp} value={allowType} onChange={(e) => setAllowType(e.target.value)}>
          <option value="WC">Ikut Work Center</option>
          {ALLOWANCE_DEFAULTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <button onClick={addStopwatch} className="bg-green-500 text-white font-bold rounded py-2">+ Tambah Stopwatch</button>
      </div>

      <div className="space-y-3 mb-4">
        {stopwatches.map((sw, idx) => (
          <div key={sw.id} className="border-2 border-slate-200 rounded-lg p-4 bg-slate-50">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-slate-700">Stopwatch {idx + 1}</h3>
              {stopwatches.length > 1 && (
                <button onClick={() => removeStopwatch(sw.id)} className="text-red-600 text-sm">Hapus</button>
              )}
            </div>
            
            <div className="grid grid-cols-2 gap-2 mb-3">
              <select className={inp} value={sw.element} onChange={(e) => updateStopwatch(sw.id, { element: e.target.value })}>
                <option value="">— Pilih Elemen —</option>
                {elementOpts.map((el) => <option key={el} value={el}>{el}</option>)}
              </select>
              <select className={inp} value={sw.wcId} onChange={(e) => updateStopwatch(sw.id, { wcId: e.target.value })}>
                <option value="">— Work Center —</option>
                {wcs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>

            <div className="text-center mb-3">
              <div className="text-4xl font-mono font-bold text-slate-800">{sw.elapsed.toFixed(2)} <span className="text-base text-slate-400">mnt</span></div>
            </div>

            <div className="flex justify-center gap-3 mb-3">
              <button onClick={() => toggleTimer(sw.id)}
                className={`${sw.running ? 'bg-red-500' : 'bg-green-500'} text-white font-bold rounded-full w-20 h-20`}>
                {sw.running ? 'STOP' : 'START'}
              </button>
              <button onClick={() => resetTimer(sw.id)} className="bg-slate-400 text-white font-bold rounded-full w-20 h-20">RESET</button>
            </div>

            <div className="flex justify-center gap-2 flex-wrap">
              {sw.cycles.map((c, i) => <div key={i} className="bg-white border rounded px-2 py-1 text-xs font-semibold">C{i + 1}: {c}</div>)}
            </div>
          </div>
        ))}
      </div>

      <button onClick={saveAll} className="w-full bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold rounded py-3 text-lg">
        Simpan Semua Time Study
      </button>
    </div>
  );
}