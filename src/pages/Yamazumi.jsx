import { useEffect, useMemo, useState } from "react";
import { getAll, saveDoc } from "../services/db";
import { SIZES, round3 } from "../utils/calc";
import { usePageState } from "../context/PageStateContext";
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, ResponsiveContainer, Cell } from "recharts";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const low = (s) => (s || "").toString().trim().toLowerCase();

const ELEMENT_COLORS = [
  "#f59e0b", "#3b82f6", "#10b981", "#ef4444", "#8b5cf6",
  "#ec4899", "#14b8a6", "#f97316", "#6366f1", "#84cc16",
  "#06b6d4", "#eab308", "#8b5cf6", "#ef4444", "#10b981",
];

const WC_COLORS = {
  "PERSIAPAN KAIN": "#3b82f6",
  "PERSIAPAN PER": "#f59e0b",
  "ASSEMBLY SPRING": "#10b981",
  "ASSEMBLY FOAM": "#8b5cf6",
  "PERSIAPAN KAYU": "#ef4444",
  "ASSEMBLY MULTIBED": "#ec4899",
  "ACCESSORIES": "#14b8a6",
};

const getWcColor = (wcName) => {
  if (!wcName) return "#94a3b8";
  const upper = wcName.toUpperCase();
  for (const [key, color] of Object.entries(WC_COLORS)) {
    if (upper.includes(key)) return color;
  }
  return "#64748b";
};

export default function Yamazumi() {
  const [articles, setArticles] = useState([]);
  const [smv, setSmv] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [loading, setLoading] = useState(true);

  const [kat, setKat] = usePageState("yz.kat", "");
  const [jenis, setJenis] = usePageState("yz.jenis", "");
  const [brand, setBrand] = usePageState("yz.brand", "");
  const [artikel, setArtikel] = usePageState("yz.artikel", "");
  const [size, setSize] = usePageState("yz.size", "200 x 160");
  const [target, setTarget] = usePageState("yz.target", 60);
  const [effTime, setEffTime] = usePageState("yz.effTime", 420);
  const [ops, setOps] = usePageState("yz.ops", 8);

  const jobKey = useMemo(() => {
    if (!artikel) return "";
    return `${jenis}|${brand}|${artikel}|${size}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  }, [jenis, brand, artikel, size]);

  const [alloc, setAlloc] = usePageState(jobKey || "yz.alloc.default", {});

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [a, s, w] = await Promise.all([
          getAll("articles"),
          getAll("smv"),
          getAll("workcenters"),
        ]);
        setArticles(a);
        setSmv(s);
        setWcs(w);
      } catch (e) {
        console.error("Yamazumi load error:", e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!jobKey) { setAlloc({}); return; }
    (async () => {
      try {
        const saved = await getAll("yamazumi");
        const found = saved.find((d) => d.id === jobKey)
          || saved.find((d) => d.id === `yz.alloc.${jenis}.${brand}.${artikel}.${size}`.replace(/^(yz\.alloc\.)(.*)$/, (_, a, b) => a + b.toUpperCase()));
        if (found) {
          setAlloc(found.alloc || {});
          setTarget(found.target || 60);
          setEffTime(found.effTime || 420);
          setOps(found.ops || 8);
        } else {
          setAlloc({});
        }
      } catch (e) {
        console.error("Yamazumi load alloc error:", e);
      }
    })();
  }, [jobKey]);

  const jenisOpts = useMemo(() => {
    if (!kat) return [];
    return [...new Set(articles.filter((a) => a.kategori === kat).map((a) => a.jenisProduk))];
  }, [kat, articles]);

  const brandOpts = useMemo(() => {
    if (!jenis) return [];
    return [...new Set(articles.filter((a) => a.jenisProduk === jenis).map((a) => a.brand))];
  }, [jenis, articles]);

  const artikelOpts = useMemo(() => {
    if (!jenis || !brand) return [];
    return [...new Set(articles.filter((a) => a.jenisProduk === jenis && a.brand === brand).map((a) => a.namaArtikel))];
  }, [jenis, brand, articles]);

  const jobRows = useMemo(() => {
    if (!artikel) return [];
    const normArt = low(artikel);
    const normSz = (size || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");
    return smv
      .filter((r) => {
        const matchArt = low(r.artikel) === normArt;
        const matchSize = (r.size || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ") === normSz || r.size === "SEMUA";
        return matchArt && matchSize;
      })
      .map((r) => {
        const wc = wcs.find((w) => w.id === r.wcId);
        return { ...r, wcName: wc?.name || "—", wcArea: wc?.area || "—" };
      })
      .sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
  }, [smv, artikel, size, wcs]);

  const opsN = useMemo(() => Math.max(1, Math.min(99, Number(ops) || 1)), [ops]);
  const targetN = useMemo(() => Number(target) || 0, [target]);
  const effN = useMemo(() => Number(effTime) || 0, [effTime]);
  const takt = useMemo(() => (targetN > 0 ? effN / targetN : 0), [targetN, effN]);

  const totalSMV = useMemo(() => round3(jobRows.reduce((s, r) => s + (r.smv || 0), 0)), [jobRows]);
  const needOps = useMemo(() => (takt > 0 ? round3(totalSMV / takt) : 0), [totalSMV, takt]);
  const capacity = useMemo(() => (totalSMV > 0 ? Math.floor((opsN * effN) / totalSMV) : 0), [totalSMV, opsN, effN]);

  const wcGroups = useMemo(() => {
    const groups = {};
    jobRows.forEach((r) => {
      const wcKey = r.wcName || "—";
      if (!groups[wcKey]) groups[wcKey] = { elements: [], totalSmv: 0 };
      groups[wcKey].elements.push(r);
      groups[wcKey].totalSmv += r.smv || 0;
    });
    return groups;
  }, [jobRows]);

  const operatorLoads = useMemo(() => {
    const loads = Array.from({ length: opsN }, (_, i) => ({
      op: i + 1,
      total: 0,
      elements: [],
      wcSet: new Set(),
    }));

    jobRows.forEach((r) => {
      const opIdx = (alloc[r.id] || 1) - 1;
      if (opIdx >= 0 && opIdx < opsN) {
        loads[opIdx].total += r.smv || 0;
        loads[opIdx].elements.push(r);
        if (r.wcName) loads[opIdx].wcSet.add(r.wcName);
      }
    });

    return loads;
  }, [alloc, jobRows, opsN]);

  const statusOf = (t) => {
    if (t === 0) return { label: "IDLE", cls: "bg-slate-200 text-slate-500", color: "#94a3b8" };
    if (takt === 0) return { label: "NO TARGET", cls: "bg-blue-100 text-blue-700", color: "#3b82f6" };
    const ratio = t / takt;
    if (ratio > 1.1) return { label: "OVERLOAD", cls: "bg-red-100 text-red-700", color: "#ef4444" };
    if (ratio > 1.0) return { label: "TIGHT", cls: "bg-orange-100 text-orange-700", color: "#f97316" };
    if (ratio < 0.7) return { label: "UNDER", cls: "bg-yellow-100 text-yellow-700", color: "#eab308" };
    return { label: "OK", cls: "bg-green-100 text-green-700", color: "#10b981" };
  };

  const chartData = useMemo(() => {
    return operatorLoads.map((op) => ({
      name: `OP ${op.op}`,
      load: round3(op.total),
      status: statusOf(op.total),
      wcCount: op.wcSet.size,
      wcList: [...op.wcSet].join(", "),
    }));
  }, [operatorLoads, takt]);

  const totalLoad = operatorLoads.reduce((sum, op) => sum + op.total, 0);
  const avgLoad = opsN > 0 ? totalLoad / opsN : 0;
  const maxLoad = Math.max(...operatorLoads.map((op) => op.total), 0);
  const balanceEfficiency = maxLoad > 0 ? (avgLoad / maxLoad) * 100 : 0;

  const autoBalance = () => {
    if (!jobRows.length) return alert("Tidak ada elemen untuk artikel ini.");
    if (opsN < 1) return alert("Jumlah operator minimal 1.");

    const a = {};
    const wcEntries = Object.entries(wcGroups);
    if (wcEntries.length === 0) return;

    const totalSmv = jobRows.reduce((sum, r) => sum + (r.smv || 0), 0);
    if (totalSmv === 0) return alert("Total SMV = 0. Cek data time study.");

    const wcOps = {};
    let opsAssigned = 0;
    const wcKeys = wcEntries.map(([k]) => k);

    wcKeys.forEach((wcKey, idx) => {
      const wcSmv = wcGroups[wcKey].totalSmv;
      const proportion = wcSmv / totalSmv;
      let opsForWc = Math.max(1, Math.round(proportion * opsN));
      if (opsAssigned + opsForWc > opsN) {
        opsForWc = Math.max(1, opsN - opsAssigned);
      }
      if (idx === wcKeys.length - 1) {
        opsForWc = Math.max(1, opsN - opsAssigned);
      }
      wcOps[wcKey] = opsForWc;
      opsAssigned += opsForWc;
    });

    let globalOpStart = 1;
    wcKeys.forEach((wcKey) => {
      const opsForWc = wcOps[wcKey];
      const elements = wcGroups[wcKey].elements;
      const loads = Array.from({ length: opsForWc }, () => 0);
      const sorted = [...elements].sort((a, b) => (b.smv || 0) - (a.smv || 0));
      sorted.forEach((r) => {
        let pick = 0;
        for (let i = 1; i < opsForWc; i++) {
          if (loads[i] < loads[pick]) pick = i;
        }
        a[r.id] = globalOpStart + pick;
        loads[pick] += r.smv || 0;
      });
      globalOpStart += opsForWc;
    });

    setAlloc(a);
    alert(`Auto-balance selesai!\n\nAlokasi per WC:\n${wcKeys.map((k) => `• ${k}: ${wcOps[k]} operator (${round3(wcGroups[k].totalSmv)} mnt)`).join("\n")}`);
  };

  const save = async () => {
    if (!artikel) return alert("Pilih artikel dulu!");
    if (!jobKey) return alert("Job key tidak valid.");
    if (Object.keys(alloc).length === 0) return alert("Belum ada alokasi. Klik Auto-Balance atau assign manual.");

    await saveDoc("yamazumi", jobKey, {
      id: jobKey,
      jobKey,
      jenis,
      brand,
      artikel,
      size,
      target: targetN,
      effTime: effN,
      ops: opsN,
      alloc,
      updatedAt: new Date().toISOString(),
    });
    alert("Layout Yamazumi tersimpan");
  };

  if (loading) {
    return (
      <div className="bg-white rounded-xl p-12 text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500 mx-auto"></div>
        <p className="mt-4 text-slate-500">Memuat data Yamazumi...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* INPUT FIELDS - Compact Version */}
      <div className="bg-white rounded-xl p-4">
        <h2 className="text-xl font-bold text-slate-800 mb-4">Yamazumi Chart & Line Balancing</h2>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
          <label className="text-xs font-semibold text-slate-600">Kategori
            <select className={inp} value={kat} onChange={(e) => { setKat(e.target.value); setJenis(""); setBrand(""); setArtikel(""); }}>
              <option value="">— Pilih —</option>
              {[...new Set(articles.map((a) => a.kategori))].map((k) => <option key={k}>{k}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Jenis Produk
            <select className={inp} value={jenis} onChange={(e) => { setJenis(e.target.value); setBrand(""); setArtikel(""); }} disabled={!kat}>
              <option value="">— Pilih —</option>
              {jenisOpts.map((j) => <option key={j}>{j}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Brand
            <select className={inp} value={brand} onChange={(e) => { setBrand(e.target.value); setArtikel(""); }} disabled={!jenis}>
              <option value="">— Pilih —</option>
              {brandOpts.map((b) => <option key={b}>{b}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Artikel
            <select className={inp} value={artikel} onChange={(e) => setArtikel(e.target.value)} disabled={!brand}>
              <option value="">— Pilih —</option>
              {artikelOpts.map((a) => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Size
            <select className={inp} value={size} onChange={(e) => setSize(e.target.value)} disabled={!artikel}>
              {SIZES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <label className="text-xs font-semibold text-slate-600">Target Output (pcs/jam)
            <input type="number" className={inp} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="60" />
          </label>
          <label className="text-xs font-semibold text-slate-600">Waktu Efektif/Shift (menit)
            <input type="number" className={inp} value={effTime} onChange={(e) => setEffTime(e.target.value)} placeholder="420" />
          </label>
          <label className="text-xs font-semibold text-slate-600">Jumlah Operator
            <input type="number" min="1" max="99" className={inp} value={ops} onChange={(e) => setOps(e.target.value)} />
          </label>
          <div className="flex items-end gap-2">
            <button onClick={autoBalance} disabled={!artikel || jobRows.length === 0} className="bg-purple-500 hover:bg-purple-600 disabled:opacity-50 text-white rounded px-3 py-1.5 text-sm font-semibold flex-1">
              Auto-Balance
            </button>
            <button onClick={() => setAlloc({})} className="border rounded px-3 py-1.5 text-sm">Reset</button>
            <button onClick={save} disabled={!artikel} className="bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-900 rounded px-3 py-1.5 text-sm font-semibold">
              Simpan
            </button>
          </div>
        </div>

        {artikel && jobRows.length === 0 && (
          <div className="mt-3 bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-700">
            ️ Artikel <b>{artikel}</b> @ {size} tidak punya data SMV.
          </div>
        )}

        {artikel && jobRows.length > 0 && (
          <div className="mt-3 bg-blue-50 border border-blue-200 rounded p-3 text-xs">
            <b>Info:</b> {jobRows.length} elemen · Total SMV: <b>{totalSMV} mnt</b>
            {takt > 0 && <> · Takt Time: <b>{round3(takt)} mnt/unit</b> · Kapasitas: <b>{capacity} pcs/shift</b></>}
            · {Object.keys(wcGroups).length} Work Center
          </div>
        )}
      </div>

      {/* KPI CARDS */}
      {artikel && jobRows.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="bg-white rounded-xl p-3 text-center">
            <div className="text-xs text-slate-500">Takt Time</div>
            <div className="text-xl font-bold text-slate-800">{takt > 0 ? `${round3(takt)} mnt` : "—"}</div>
          </div>
          <div className="bg-white rounded-xl p-3 text-center">
            <div className="text-xs text-slate-500">Total SMV</div>
            <div className="text-xl font-bold text-amber-600">{totalSMV} mnt</div>
          </div>
          <div className="bg-white rounded-xl p-3 text-center">
            <div className="text-xs text-slate-500">Operator Dibutuhkan</div>
            <div className="text-xl font-bold text-slate-800">{needOps}</div>
          </div>
          <div className="bg-white rounded-xl p-3 text-center">
            <div className="text-xs text-slate-500">Kapasitas/Shift</div>
            <div className="text-xl font-bold text-green-700">{capacity} pcs</div>
          </div>
          <div className="bg-white rounded-xl p-3 text-center">
            <div className="text-xs text-slate-500">Balance Efficiency</div>
            <div className={`text-xl font-bold ${balanceEfficiency >= 85 ? "text-green-600" : "text-amber-600"}`}>
              {balanceEfficiency.toFixed(1)}%
            </div>
          </div>
        </div>
      )}

      {/* MANUAL ASSIGN TABLE - Dipindah ke atas */}
      {artikel && jobRows.length > 0 && (
        <div className="bg-white rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-slate-700">Assign Elemen ke Operator (Manual)</h3>
            <span className="text-xs text-slate-500">{jobRows.length} elemen · {opsN} operator</span>
          </div>
          <div className="overflow-auto max-h-[40vh]">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0">
                <tr>
                  {["Elemen", "Work Center", "SMV", "Operator"].map((h) => (
                    <th key={h} className="text-left px-3 py-2">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobRows.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-slate-50">
                    <td className="px-3 py-1.5">{r.element}</td>
                    <td className="px-3 py-1.5">
                      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold text-white" style={{ backgroundColor: getWcColor(r.wcName) }}>
                        {r.wcName}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 font-mono">{round3(r.smv)}</td>
                    <td className="px-3 py-1.5">
                      <select
                        className={inp + " w-20"}
                        value={alloc[r.id] || 1}
                        onChange={(e) => setAlloc({ ...alloc, [r.id]: Number(e.target.value) })}
                      >
                        {Array.from({ length: opsN }, (_, i) => (
                          <option key={i + 1} value={i + 1}>OP {i + 1}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* WC DISTRIBUTION CARDS */}
      {artikel && jobRows.length > 0 && Object.keys(wcGroups).length > 0 && (
        <div className="bg-white rounded-xl p-4">
          <h3 className="font-bold text-slate-700 mb-3">Distribusi per Work Center</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {Object.entries(wcGroups).map(([wcName, data]) => {
              const opsForWc = new Set(
                data.elements
                  .filter((r) => alloc[r.id])
                  .map((r) => alloc[r.id])
              ).size;
              return (
                <div key={wcName} className="border rounded-lg p-3" style={{ borderLeft: `4px solid ${getWcColor(wcName)}` }}>
                  <div className="font-semibold text-sm">{wcName}</div>
                  <div className="text-xs text-slate-500 mt-1">
                    {data.elements.length} elemen · {round3(data.totalSmv)} mnt
                  </div>
                  <div className="text-xs text-amber-700 font-semibold mt-1">
                    → {opsForWc} operator
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* OPERATOR DETAIL CARDS - Redesign */}
      {artikel && jobRows.length > 0 && (
        <div className="bg-white rounded-xl p-4">
          <h3 className="font-bold text-slate-700 mb-3"> Detail Beban per Operator</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {operatorLoads.map((op) => {
              const status = statusOf(op.total);
              return (
                <div key={op.op} className="border rounded-lg p-3 bg-slate-50">
                  <div className="flex items-center justify-between mb-2">
                    <div className="font-bold text-slate-800">OP {op.op}</div>
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold ${status.cls}`}>
                      {status.label}
                    </span>
                  </div>
                  <div className="text-lg font-bold text-amber-600 mb-2">
                    {round3(op.total)} mnt
                  </div>
                  <div className="text-xs text-slate-500 mb-2">
                    {op.elements.length} elemen · {op.wcSet.size} WC
                  </div>
                  {op.wcSet.size > 1 && (
                    <div className="text-[10px] text-amber-600 mb-2">
                      Multi-WC (kurang ideal)
                    </div>
                  )}
                  <div className="space-y-1">
                    {op.elements.map((r) => (
                      <div key={r.id} className="flex items-center gap-1 text-xs">
                        <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: getWcColor(r.wcName) }}></span>
                        <span className="flex-1 truncate">{r.element}</span>
                        <span className="font-mono text-slate-600">{round3(r.smv)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CHART */}
      {artikel && jobRows.length > 0 && (
        <div className="bg-white rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-slate-700">Yamazumi Chart — Beban per Operator</h3>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" />
              <YAxis label={{ value: "Menit", angle: -90, position: "insideLeft" }} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const d = payload[0].payload;
                  return (
                    <div className="bg-white border rounded p-2 text-xs shadow">
                      <div className="font-bold">{d.name}</div>
                      <div>Beban: {d.load} mnt</div>
                      <div>WC: {d.wcCount} ({d.wcList || "—"})</div>
                      <div className={d.status.cls.replace("bg-", "text-").replace("-100", "-700")}>
                        Status: {d.status.label}
                      </div>
                    </div>
                  );
                }}
              />
              {takt > 0 && <ReferenceLine y={takt} stroke="#ef4444" strokeDasharray="3 3" label={{ value: `Takt ${round3(takt)}`, position: "right" }} />}
              <Bar dataKey="load" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, i) => (
                  <Cell key={i} fill={entry.status.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}