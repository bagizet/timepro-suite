import { useEffect, useMemo, useState } from "react";
import { getAll } from "../services/db";
import { round3 } from "../utils/calc";
import { usePageState } from "../context/PageStateContext";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const normSize = (s) => (s || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");

// ====== CSS-ONLY BAR CHART (ringan, no library) ======
const BarChart = ({ data, height = 120, color = "bg-amber-500" }) => {
  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center text-slate-400 text-xs py-8">
        Belum ada data untuk ditampilkan
      </div>
    );
  }
  const max = Math.max(...data.map((d) => d.value), 1);
  const barWidth = Math.min(60, Math.floor(100 / data.length));
  return (
    <div className="flex items-end gap-1 justify-center" style={{ height: `${height}px` }}>
      {data.map((d, i) => {
        const barHeight = (d.value / max) * 100;
        return (
          <div key={i} className="flex flex-col items-center" style={{ width: `${barWidth}px` }}>
            <div className="text-[10px] text-slate-600 font-semibold mb-1">
              {d.value > 0 ? d.value.toFixed(1) : "0"}
            </div>
            <div
              className={`${color} rounded-t transition-all duration-300 hover:opacity-80`}
              style={{ width: "100%", height: `${Math.max(barHeight, 4)}%`, minHeight: "4px" }}
              title={`${d.label}: ${d.value.toFixed(2)}`}
            />
            <div className="text-[9px] text-slate-500 mt-1 text-center truncate w-full">
              {d.label}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = usePageState("dash.tab", "ringkasan");
  const [loading, setLoading] = useState(true);

  const [arts, setArts] = useState([]);
  const [smv, setSmv] = useState([]);
  const [pics, setPics] = useState([]);
  const [comps, setComps] = useState([]);
  const [links, setLinks] = useState([]);
  const [maps, setMaps] = useState([]);
  const [logs, setLogs] = useState([]);
  const [lines, setLines] = useState([]);

  const [, setKat] = usePageState("smv.kat", "");
  const [, setJenis] = usePageState("smv.jenis", "");
  const [, setBrand] = usePageState("smv.brand", "");
  const [, setArtikel] = usePageState("smv.artikel", "");

  const role = user?.role || "viewer";
  const isAdmin = role === "admin";
  const isIE = role === "ie";
  const canSeeHealth = isAdmin || isIE;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [a, s, p, c, l, m, logsData, linesData] = await Promise.all([
          getAll("articles"),
          getAll("smv"),
          getAll("pics"),
          getAll("components"),
          getAll("bomLinks"),
          getAll("elemMap"),
          getAll("prodLogs"),
          getAll("lines"),
        ]);
        if (cancelled) return;
        setArts(a);
        setSmv(s);
        setPics(p);
        setComps(c);
        setLinks(l);
        setMaps(m);
        setLogs(logsData);
        setLines(linesData);
      } catch (e) {
        console.error("Dashboard load error:", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ====== KPI HARI INI (dari prodLogs) ======
  const today = new Date().toISOString().slice(0, 10);
  const todayLogs = useMemo(() => logs.filter((l) => l.date === today), [logs, today]);

  const kpiToday = useMemo(() => {
    const totalEU = todayLogs.reduce((sum, l) => sum + (l.totalEU || 0), 0);
    const totalManHours = todayLogs.reduce((sum, l) => sum + (l.hcActual || 0) * (l.effHours || 0), 0);
    const avgEfficiency =
      todayLogs.length > 0
        ? todayLogs.reduce((sum, l) => sum + (l.efficiency || 0), 0) / todayLogs.length
        : 0;
    const avgPPH = totalManHours > 0 ? totalEU / totalManHours : 0;
    const activeLines = todayLogs.length;
    return { totalEU, totalManHours, avgEfficiency, avgPPH, activeLines };
  }, [todayLogs]);

  // ====== TREND 7 HARI ======
  const trend7Days = useMemo(() => {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const dayLogs = logs.filter((l) => l.date === dateStr);
      const eu = dayLogs.reduce((sum, l) => sum + (l.totalEU || 0), 0);
      days.push({
        label: d.toLocaleDateString("id-ID", { weekday: "short" }),
        value: eu,
      });
    }
    return days;
  }, [logs]);

  // ====== QUICK STATS (LINEAR, RINGAN) ======
  const quickStats = useMemo(() => {
    // 1. Artikel tanpa SMV
    const artikelSet = new Set(
      smv.map((r) => `${r.jenisProduk}|${r.brand}|${r.artikel}`)
    );
    const artikelTanpaSmv = arts.filter(
      (a) => a.status === "ACTIVE" && !artikelSet.has(`${a.jenisProduk}|${a.brand}|${a.namaArtikel}`)
    ).length;

    // 2. Elemen tanpa WC
    const elemenTanpaWc = smv.filter((r) => !r.wcId).length;

    // 3. Komponen orphan (tidak terhubung ke link manapun)
    const linkedComps = new Set();
    links.forEach((l) => {
      linkedComps.add(l.parent);
      linkedComps.add(l.child);
    });
    const komponenOrphan = comps.filter((c) => !linkedComps.has(c.id)).length;

    // 4. Line belum setup
    const lineBelumSetup = lines.filter((l) => !l.baseSmv || l.baseSmv === 0).length;

    // 5. Artikel tanpa PIC
    const artikelTanpaPic = arts.filter((a) => !a.pic || a.pic === " ").length;

    return {
      artikelTanpaSmv,
      elemenTanpaWc,
      komponenOrphan,
      lineBelumSetup,
      artikelTanpaPic,
    };
  }, [arts, smv, comps, links, lines]);

  // ====== TABEL ARTIKEL DENGAN SMV (EXPANDABLE ROW) ======
  const artikelGroups = useMemo(() => {
    const groups = {};
    smv.forEach((r) => {
      const key = `${r.jenisProduk}|${r.brand}|${r.artikel}`;
      if (!groups[key]) {
        groups[key] = {
          artikel: r.artikel,
          jenis: r.jenisProduk,
          brand: r.brand,
          sizes: {},
          totalElemen: new Set(),
        };
      }
      groups[key].totalElemen.add(r.element);
      const sizeKey = normSize(r.size);
      if (!groups[key].sizes[sizeKey]) {
        groups[key].sizes[sizeKey] = { size: sizeKey, smv: 0, count: 0 };
      }
      groups[key].sizes[sizeKey].smv += r.smv || 0;
      groups[key].sizes[sizeKey].count += 1;
    });

    return Object.values(groups)
      .map((g) => {
        const sizeList = Object.values(g.sizes).sort((a, b) => a.size.localeCompare(b.size));
        const smvValues = sizeList.map((s) => s.smv).filter((v) => v > 0);
        const minSmv = smvValues.length > 0 ? Math.min(...smvValues) : 0;
        const maxSmv = smvValues.length > 0 ? Math.max(...smvValues) : 0;
        const baseSmv = sizeList.find((s) => s.size === "200 x 160")?.smv || 0;
        return {
          ...g,
          sizeList,
          minSmv: round3(minSmv),
          maxSmv: round3(maxSmv),
          baseSmv: round3(baseSmv),
          totalElemen: g.totalElemen.size,
          totalSmv: round3(sizeList.reduce((sum, s) => sum + s.smv, 0)),
        };
      })
      .sort((a, b) => a.artikel.localeCompare(b.artikel));
  }, [smv]);

  const [expandedRows, setExpandedRows] = useState({});
  const toggleExpand = (key) => {
    setExpandedRows((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const openArtikel = (g) => {
    setKat("");
    setJenis(g.jenis);
    setBrand(g.brand);
    setArtikel(g.artikel);
    navigate("/smv");
  };

  const card = (label, val, color, subtitle) => (
    <div className="bg-white rounded-xl p-4 text-center shadow-sm">
      <div className="text-xs text-slate-500 mb-1">{label}</div>
      <div className={`text-2xl font-bold ${color}`}>{val}</div>
      {subtitle && <div className="text-[10px] text-slate-400 mt-1">{subtitle}</div>}
    </div>
  );

  if (loading) {
    return (
      <div className="bg-white rounded-xl p-12 text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500 mx-auto"></div>
        <p className="mt-4 text-slate-500">Memuat data dashboard...</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Dashboard Executive</h2>
          <p className="text-xs text-slate-500 mt-1">
            Selamat datang, <b>{user?.name || "User"}</b> ({role.toUpperCase()})
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab("ringkasan")}
            className={`px-4 py-2 rounded text-sm font-semibold ${tab === "ringkasan" ? "bg-amber-500 text-slate-900" : "bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"}`}
          >
            Ringkasan
          </button>
          {canSeeHealth && (
            <button
              onClick={() => setTab("health")}
              className={`px-4 py-2 rounded text-sm font-semibold ${tab === "health" ? "bg-amber-500 text-slate-900" : "bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"}`}
            >
              Quick Stats
            </button>
          )}
        </div>
      </div>

      {tab === "ringkasan" && (
        <div className="space-y-4">
          {/* KPI HARI INI */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl p-4 border border-blue-200">
            <h3 className="font-bold text-slate-700 mb-3"> KPI Produksi Hari Ini ({today})</h3>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {card("Output (EU)", kpiToday.totalEU.toFixed(1), "text-purple-700", "Equivalent Units")}
              {card("Efisiensi", `${kpiToday.avgEfficiency.toFixed(1)}%`, kpiToday.avgEfficiency >= 85 ? "text-green-600" : "text-red-600", "Rata-rata")}
              {card("PPH", kpiToday.avgPPH.toFixed(2), "text-blue-600", "EU per jam")}
              {card("Line Aktif", kpiToday.activeLines, "text-amber-600", "dari total line")}
              {card("Man-Hours", kpiToday.totalManHours.toFixed(1), "text-slate-700", "Total jam kerja")}
            </div>
            {todayLogs.length === 0 && (
              <p className="text-xs text-slate-500 mt-3 text-center">
                 Belum ada log produksi hari ini. Data akan muncul otomatis setelah tim input di menu Produktivitas & PPH.
              </p>
            )}
          </div>

          {/* TREND 7 HARI */}
          <div className="bg-white rounded-xl p-4 shadow-sm">
            <h3 className="font-bold text-slate-700 mb-3">Trend Output 7 Hari Terakhir</h3>
            <BarChart data={trend7Days} height={150} color="bg-gradient-to-t from-amber-500 to-amber-400" />
          </div>

          {/* QUICK STATS SUMMARY */}
          {canSeeHealth && (
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <h3 className="font-bold text-slate-700 mb-3">Quick Stats (Data Health)</h3>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {card("Artikel tanpa SMV", quickStats.artikelTanpaSmv, quickStats.artikelTanpaSmv > 0 ? "text-red-600" : "text-green-600", "perlu time study")}
                {card("Elemen tanpa WC", quickStats.elemenTanpaWc, quickStats.elemenTanpaWc > 0 ? "text-amber-600" : "text-green-600", "belum di-assign")}
                {card("Komponen Orphan", quickStats.komponenOrphan, quickStats.komponenOrphan > 0 ? "text-amber-600" : "text-green-600", "tidak terhubung")}
                {card("Line belum setup", quickStats.lineBelumSetup, quickStats.lineBelumSetup > 0 ? "text-red-600" : "text-green-600", "Base SMV = 0")}
                {card("Artikel tanpa PIC", quickStats.artikelTanpaPic, quickStats.artikelTanpaPic > 0 ? "text-amber-600" : "text-green-600", "perlu assignment")}
              </div>
            </div>
          )}

          {/* TABEL ARTIKEL DENGAN SMV (EXPANDABLE) */}
          <div className="bg-white rounded-xl p-4 shadow-sm">
            <h3 className="font-bold text-slate-700 mb-2">Artikel dengan Data SMV (klik untuk expand semua size)</h3>
            {artikelGroups.length === 0 ? (
              <p className="text-sm text-slate-500">Belum ada data time study.</p>
            ) : (
              <div className="overflow-auto max-h-[50vh]">
                <table className="w-full text-sm">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 w-8"></th>
                      {["Artikel", "Jenis", "Brand", "# Elemen", "# Size", "SMV Range", "Base (200x160)", ""].map((h) => (
                        <th key={h} className="text-left px-3 py-2">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {artikelGroups.map((g, i) => {
                      const key = `${g.jenis}|${g.brand}|${g.artikel}`;
                      const isExpanded = expandedRows[key];
                      return (
                        <>
                          <tr key={i} className="border-t hover:bg-amber-50 cursor-pointer" onClick={() => toggleExpand(key)}>
                            <td className="px-3 py-1.5 text-slate-500">{isExpanded ? "▾" : "▸"}</td>
                            <td className="px-3 py-1.5 font-semibold">{g.artikel}</td>
                            <td className="px-3 py-1.5 text-xs">{g.jenis}</td>
                            <td className="px-3 py-1.5">{g.brand}</td>
                            <td className="px-3 py-1.5">{g.totalElemen}</td>
                            <td className="px-3 py-1.5">{g.sizeList.length}</td>
                            <td className="px-3 py-1.5 text-xs">
                              {g.minSmv === g.maxSmv ? (
                                <span className="text-slate-600">{g.minSmv}</span>
                              ) : (
                                <span className="text-amber-700">{g.minSmv} - {g.maxSmv}</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 font-semibold text-amber-600">{g.baseSmv}</td>
                            <td className="px-3 py-1.5">
                              <button
                                onClick={(e) => { e.stopPropagation(); openArtikel(g); }}
                                className="text-blue-600 hover:text-blue-700 text-xs font-semibold"
                              >
                                Buka →
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr key={`${i}-expand`} className="bg-slate-50">
                              <td></td>
                              <td colSpan={8} className="px-3 py-2">
                                <div className="flex flex-wrap gap-2">
                                  {g.sizeList.map((s, si) => (
                                    <div
                                      key={si}
                                      className={`px-3 py-1 rounded border text-xs ${
                                        s.size === "200 x 160"
                                          ? "bg-amber-100 border-amber-300 font-bold"
                                          : "bg-white border-slate-200"
                                      }`}
                                    >
                                      <span className="text-slate-600">{s.size}:</span>{" "}
                                      <span className="text-amber-700 font-semibold">{round3(s.smv)} mnt</span>
                                      <span className="text-slate-400 ml-1">({s.count} elemen)</span>
                                      {s.size === "200 x 160" && <span className="ml-1">★</span>}
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "health" && canSeeHealth && (
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-bold text-slate-700 mb-3">Quick Stats Detail</h3>
          <p className="text-xs text-slate-500 mb-4">
            Statistik kesehatan data — semua dihitung dengan loop linear (ringan, instant load).
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Artikel tanpa SMV */}
            <div className="border rounded-lg p-3">
              <h4 className="font-semibold text-slate-700 mb-2">
                Artikel tanpa Time Study ({quickStats.artikelTanpaSmv})
              </h4>
              <div className="max-h-40 overflow-auto text-xs space-y-1">
                {arts
                  .filter((a) => a.status === "ACTIVE" && !smv.some((r) => r.artikel === a.namaArtikel && r.jenisProduk === a.jenisProduk && r.brand === a.brand))
                  .slice(0, 20)
                  .map((a, i) => (
                    <div key={i} className="flex justify-between items-center bg-red-50 rounded px-2 py-1">
                      <span>{a.namaArtikel}</span>
                      <button onClick={() => openArtikel({ artikel: a.namaArtikel, jenis: a.jenisProduk, brand: a.brand })} className="text-blue-600 text-[10px]">Buka →</button>
                    </div>
                  ))}
                {quickStats.artikelTanpaSmv === 0 && <p className="text-green-600">Semua artikel aktif sudah punya data SMV</p>}
              </div>
            </div>

            {/* Elemen tanpa WC */}
            <div className="border rounded-lg p-3">
              <h4 className="font-semibold text-slate-700 mb-2">
                Elemen tanpa Work Center ({quickStats.elemenTanpaWc})
              </h4>
              <div className="max-h-40 overflow-auto text-xs space-y-1">
                {smv
                  .filter((r) => !r.wcId)
                  .slice(0, 20)
                  .map((r, i) => (
                    <div key={i} className="bg-amber-50 rounded px-2 py-1">
                      {r.element} ({r.artikel})
                    </div>
                  ))}
                {quickStats.elemenTanpaWc === 0 && <p className="text-green-600">Semua elemen sudah punya WC</p>}
              </div>
            </div>

            {/* Komponen Orphan */}
            <div className="border rounded-lg p-3">
              <h4 className="font-semibold text-slate-700 mb-2">
                Komponen Orphan ({quickStats.komponenOrphan})
              </h4>
              <div className="max-h-40 overflow-auto text-xs space-y-1">
                {comps
                  .filter((c) => {
                    const isLinked = links.some((l) => l.parent === c.id || l.child === c.id);
                    return !isLinked;
                  })
                  .slice(0, 20)
                  .map((c, i) => (
                    <div key={i} className="bg-slate-50 rounded px-2 py-1 font-mono">
                      {c.id}
                    </div>
                  ))}
                {quickStats.komponenOrphan === 0 && <p className="text-green-600">Semua komponen terhubung ke BOM</p>}
              </div>
            </div>

            {/* Line belum setup */}
            <div className="border rounded-lg p-3">
              <h4 className="font-semibold text-slate-700 mb-2">
                Line belum Setup ({quickStats.lineBelumSetup})
              </h4>
              <div className="max-h-40 overflow-auto text-xs space-y-1">
                {lines
                  .filter((l) => !l.baseSmv || l.baseSmv === 0)
                  .slice(0, 20)
                  .map((l, i) => (
                    <div key={i} className="bg-red-50 rounded px-2 py-1">
                      {l.name} ({l.branchPlant})
                    </div>
                  ))}
                {quickStats.lineBelumSetup === 0 && <p className="text-green-600">Semua line sudah punya Base SMV</p>}
              </div>
            </div>
          </div>

          <button
            onClick={() => setTab("ringkasan")}
            className="mt-4 border rounded px-4 py-1.5 text-sm hover:bg-slate-50"
          >
            ← Kembali ke Ringkasan
          </button>
        </div>
      )}
    </div>
  );
}