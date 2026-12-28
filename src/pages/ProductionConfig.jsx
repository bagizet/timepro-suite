import { useEffect, useMemo, useState } from "react";
import { getAll, getWhere, saveDoc } from "../services/db";
import { usePageState } from "../context/PageStateContext";
import { parseSize, matchArtikelByCode, refCt } from "../utils/capacity";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const toMin = (t) => { if (!t) return null; const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const span = (a, b) => {
  const x = toMin(a), y = toMin(b);
  if (x == null || y == null) return 0;
  let d = y - x; if (d < 0) d += 24 * 60;
  return d;
};

export default function ProductionConfig() {
  const [wcs, setWcs] = useState([]);
  const [configs, setConfigs] = useState([]);
  const [bp, setBp] = usePageState("pc.bp", "");
  const [eff, setEff] = useState("");
  const [shifts, setShifts] = useState([]);
  const [lines, setLines] = useState([]);
  const [eqRefs, setEqRefs] = useState([]);
  const [nShift, setNShift] = useState({ name: "", masuk: "", keluar: "", rs: "", re: "" });
  const [nLine, setNLine] = useState({ name: "", ops: 10 });
  const [eqWc, setEqWc] = useState("");
  const [eqCode, setEqCode] = useState("");
  const [eqPrev, setEqPrev] = useState(null);
  const [eqCt, setEqCt] = useState("");

  const load = async () => {
    setWcs(await getAll("workcenters"));
    setConfigs(await getAll("prodConfig"));
  };
  useEffect(() => { load(); }, []);

  const bpOptions = useMemo(() => {
    const m = {};
    wcs.forEach((w) => { if (w.branchPlant) m[w.branchPlant] = w.area || ""; });
    return Object.entries(m).sort();
  }, [wcs]);
  const bpWcs = useMemo(() => wcs.filter((w) => w.branchPlant === bp), [wcs, bp]);

  const cur = configs.find((c) => c.id === bp);
  useEffect(() => {
    setEff(cur?.reducePct ?? cur?.effPct ?? cur?.fillPct ?? "");
    setShifts(cur?.shifts || []);
    setLines(cur?.lines || []);
    setEqRefs(cur?.eqRefs || []);
    setEqWc(""); setEqCode(""); setEqPrev(null); setEqCt("");
  }, [bp, configs]);

  const effNum = Number(eff) || 0;
  // RUMUS BENAR: Nett = Gross − (Gross × %Efisiensi)
  const calcNett = (g) => Math.round((g * (100 - effNum)) / 100);
  const grossOf = (s) => s.gross ?? span(s.masuk, s.keluar) - span(s.rs, s.re);

  const prevGross = nShift.masuk && nShift.keluar ? span(nShift.masuk, nShift.keluar) - span(nShift.rs, nShift.re) : 0;
  const prevNett = calcNett(prevGross);

  const addShift = () => {
    if (!nShift.name || !nShift.masuk || !nShift.keluar) return alert("Nama shift, jam masuk & jam keluar wajib!");
    const gross = span(nShift.masuk, nShift.keluar) - span(nShift.rs, nShift.re);
    setShifts([...shifts, { name: nShift.name, masuk: nShift.masuk, keluar: nShift.keluar, rs: nShift.rs || "", re: nShift.re || "", gross, nett: calcNett(gross) }]);
    setNShift({ name: "", masuk: "", keluar: "", rs: "", re: "" });
  };

  const onEqCode = async (code) => {
    setEqCode(code);
    if (!code || !eqWc) { setEqPrev(null); setEqCt(""); return; }
    const art = matchArtikelByCode(await getAll("articles"), code);
    const size = parseSize(code);
    if (!art) { setEqPrev({ artikel: "", size, ct: 0 }); setEqCt(""); return; }
    const rows = await getWhere("smv", "artikel", art.namaArtikel);
    const ct = refCt(rows, art.namaArtikel, size, eqWc);
    setEqPrev({ artikel: art.namaArtikel, size, ct });
    setEqCt(String(ct));
  };

  const addEq = () => {
    if (!eqWc || !eqPrev?.artikel) return alert("Pilih work center & kode barang yang valid!");
    setEqRefs([...eqRefs.filter((r) => r.wcId !== eqWc), { wcId: eqWc, code: eqCode, artikel: eqPrev.artikel, size: eqPrev.size, ct: Number(eqCt) || eqPrev.ct }]);
    setEqWc(""); setEqCode(""); setEqPrev(null); setEqCt("");
  };

  const saveAll = async () => {
    if (!bp) return alert("Pilih branch plant dulu!");
    await saveDoc("prodConfig", bp, {
      id: bp, branchPlant: bp, area: bpOptions.find(([k]) => k === bp)?.[1] || "",
      reducePct: effNum, effPct: effNum,
      shifts: shifts.map((s) => ({ ...s, gross: grossOf(s), nett: calcNett(grossOf(s)) })),
      lines, eqRefs,
      updatedAt: new Date().toISOString(),
    });
    load();
    alert("Konfigurasi produksi tersimpan!");
  };

  return (
    <div>
      <h2 className="text-xl font-bold text-slate-800 mb-1">Production Config (Kapasitas Terpasang)</h2>
      <p className="text-sm text-slate-500 mb-4">
        💡 <b>Gross</b> = (jam keluar − jam masuk) − istirahat · <b>Nett (NAT)</b> = Gross − (Gross × %Efisiensi) ·
        <b> Acuan EQ</b> = produk pembanding per work center untuk report realisasi.
      </p>

      <div className="bg-white rounded-xl p-4 mb-4 grid grid-cols-2 md:grid-cols-3 gap-3">
        <label className="text-xs font-semibold text-slate-600">Branch Plant
          <select className={inp} value={bp} onChange={(e) => setBp(e.target.value)}>
            <option value="">— Pilih Branch Plant —</option>
            {bpOptions.map(([k, area]) => <option key={k} value={k}>{k} · {area}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">% Efisiensi (pengurang)
          <input type="number" className={`${inp} no-spinner`} value={eff} onChange={(e) => setEff(e.target.value)} placeholder="mis. 10" />
        </label>
        <div className="flex items-end text-xs text-slate-500 pb-2">
          %Efisiensi mengurangi Gross menjadi Nett (NAT) sesuai kebijakan perusahaan.
        </div>
      </div>

      {!bp ? (
        <div className="bg-white rounded-xl p-8 text-center text-slate-500 text-sm">Pilih branch plant untuk mulai setting.</div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-2">⏰ Shift ({shifts.length})</h3>
            <table className="w-full text-sm mb-3">
              <thead className="bg-slate-100"><tr>{["Shift", "Jam", "Istirahat", "Gross", "Nett", ""].map((h) => <th key={h} className="text-left px-2 py-2">{h}</th>)}</tr></thead>
              <tbody>
                {shifts.map((s, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-2 py-1.5 font-semibold">{s.name}</td>
                    <td className="px-2 py-1.5 text-xs">{s.masuk}–{s.keluar}</td>
                    <td className="px-2 py-1.5 text-xs">{s.rs ? `${s.rs}–${s.re}` : "—"}</td>
                    <td className="px-2 py-1.5">{grossOf(s)}</td>
                    <td className="px-2 py-1.5 font-semibold text-amber-600">{calcNett(grossOf(s))}</td>
                    <td className="px-2 py-1.5"><button className="text-red-600" onClick={() => setShifts(shifts.filter((_, x) => x !== i))}>Hapus</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid grid-cols-2 gap-2">
              <input className={inp + " col-span-2"} placeholder="Nama (mis. Shift 1)" value={nShift.name} onChange={(e) => setNShift({ ...nShift, name: e.target.value })} />
              <label className="text-xs font-semibold text-slate-600">Jam Masuk<input type="time" className={inp} value={nShift.masuk} onChange={(e) => setNShift({ ...nShift, masuk: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Jam Keluar<input type="time" className={inp} value={nShift.keluar} onChange={(e) => setNShift({ ...nShift, keluar: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Istirahat Mulai<input type="time" className={inp} value={nShift.rs} onChange={(e) => setNShift({ ...nShift, rs: e.target.value })} /></label>
              <label className="text-xs font-semibold text-slate-600">Istirahat Selesai<input type="time" className={inp} value={nShift.re} onChange={(e) => setNShift({ ...nShift, re: e.target.value })} /></label>
            </div>
            <div className="flex items-center gap-2 mt-2">
              <div className="text-xs bg-slate-50 rounded px-2 py-1">Auto: Gross <b>{prevGross}</b> · Nett <b className="text-amber-600">{prevNett}</b> mnt</div>
              <button className="bg-amber-500 rounded px-3 py-1.5 text-sm font-semibold ml-auto" onClick={addShift}>+ Tambah Shift</button>
            </div>
          </div>

          <div className="bg-white rounded-xl p-4">
            <h3 className="font-bold text-slate-700 mb-2">Line & Operator Terpasang ({lines.length})</h3>
            <table className="w-full text-sm mb-3">
              <thead className="bg-slate-100"><tr>{["Nama Line", "Operator Aktual", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5 font-semibold">{l.name}</td>
                    <td className="px-3 py-1.5">{l.ops} orang</td>
                    <td className="px-3 py-1.5"><button className="text-red-600" onClick={() => setLines(lines.filter((_, x) => x !== i))}>Hapus</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex gap-2">
              <input className={inp} placeholder="Nama line (bebas per pabrik)" value={nLine.name} onChange={(e) => setNLine({ ...nLine, name: e.target.value })} />
              <input type="number" className={`${inp} no-spinner w-28`} value={nLine.ops} onChange={(e) => setNLine({ ...nLine, ops: e.target.value })} />
              <button className="bg-amber-500 rounded px-3 py-1.5 text-sm font-semibold whitespace-nowrap"
                onClick={() => { if (!nLine.name) return; setLines([...lines, { name: nLine.name, ops: Number(nLine.ops) || 0 }]); setNLine({ name: "", ops: 10 }); }}>+ Tambah</button>
            </div>
          </div>

          <div className="bg-white rounded-xl p-4 md:col-span-2">
            <h3 className="font-bold text-slate-700 mb-1">Produk Acuan EQ per Work Center ({eqRefs.length})</h3>
            <p className="text-xs text-slate-500 mb-3">Cukup masukkan kode barang → nama artikel, size & CT acuan ter-autofill dari SMV Database (beban produk acuan di WC tersebut).</p>
            <table className="w-full text-sm mb-3">
              <thead className="bg-slate-100"><tr>{["Work Center", "Kode Acuan", "Artikel", "Size", "CT Acuan (mnt)", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
              <tbody>
                {eqRefs.map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5">{(wcs.find((w) => w.id === r.wcId) || {}).name || r.wcId}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{r.code}</td>
                    <td className="px-3 py-1.5 font-semibold">{r.artikel}</td>
                    <td className="px-3 py-1.5">{r.size}</td>
                    <td className="px-3 py-1.5">
                      <input type="number" className="w-24 border rounded px-1 py-0.5 text-xs no-spinner" value={r.ct}
                        onChange={(e) => setEqRefs(eqRefs.map((x, xi) => xi === i ? { ...x, ct: Number(e.target.value) || 0 } : x))} />
                    </td>
                    <td className="px-3 py-1.5"><button className="text-red-600" onClick={() => setEqRefs(eqRefs.filter((_, x) => x !== i))}>Hapus</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <label className="text-xs font-semibold text-slate-600">Work Center
                <select className={inp} value={eqWc} onChange={(e) => { setEqWc(e.target.value); onEqCode(eqCode); }}>
                  <option value="">—</option>{bpWcs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600 col-span-2">Kode Barang Acuan
                <input className={inp} value={eqCode} onChange={(e) => onEqCode(e.target.value)} placeholder="mis. KBR0010100111445200120" />
              </label>
              <label className="text-xs font-semibold text-slate-600">CT Acuan (auto)
                <input type="number" className={`${inp} no-spinner`} value={eqCt} onChange={(e) => setEqCt(e.target.value)} placeholder="auto" />
              </label>
              <div className="flex items-end">
                <button className="bg-amber-500 rounded px-3 py-1.5 text-sm font-semibold w-full" onClick={addEq}>+ Set Acuan</button>
              </div>
            </div>
            {eqPrev && (
              <p className="text-xs mt-2 text-slate-600">
                Auto: <b>{eqPrev.artikel || "(artikel tidak ditemukan)"}</b> · size <b>{eqPrev.size || "—"}</b> · CT acuan <b className="text-amber-600">{eqPrev.ct} mnt</b>
              </p>
            )}
          </div>
        </div>
      )}

      {bp && (
        <button onClick={saveAll} className="mt-4 bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold rounded px-6 py-2">Simpan Konfigurasi {bp}</button>
      )}

      <style>{`
        .no-spinner::-webkit-inner-spin-button, .no-spinner::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        .no-spinner { -moz-appearance: textfield; }
      `}</style>
    </div>
  );
}