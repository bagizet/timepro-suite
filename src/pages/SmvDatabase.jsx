import { useEffect, useMemo, useRef, useState } from "react";
import { getAll, getWhere, removeDoc, batchUpsert, getDocById, saveDoc } from "../services/db";
import { ALLOWANCE_DEFAULTS, avgOT, basicTime, calcSMV, outputPerHour, round3, multiplierFor, DEFAULT_BASE_SIZE } from "../utils/calc";
import { parseSize } from "../utils/capacity";
import { usePageState } from "../context/PageStateContext";
import { useAuth } from "../context/AuthContext";
import PageHeader from "../components/PageHeader";
import Papa from "papaparse";
import * as XLSX from "xlsx";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const PAGE = 50;
const slug = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const linesOf = (t) => (t || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "");
const keyOf = (r) => `${r.jenisProduk}|${r.brand}|${r.artikel}|${r.size}|${r.element}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const tagOf = (code) => (code || "").slice(0, 2).toUpperCase();
const norm = (s) => (s || "").toString().trim().toUpperCase();
const low = (s) => (s || "").toString().trim().toLowerCase();
const EPS = 0.001;

const findSizeProfile = (profiles, kat, jenis) => {
  const k = norm(kat), j = norm(jenis);
  return (
    profiles.find((p) => norm(p.kategori) === k && norm(p.jenisProduk) === j) ||
    profiles.find((p) => norm(p.kategori) === k && !p.jenisProduk) ||
    null
  );
};
const sizesOfProfile = (p) => (p && Array.isArray(p.sizes) && p.sizes.length ? p.sizes : []);
const baseOfProfile = (p) => (p && p.baseSize ? p.baseSize : DEFAULT_BASE_SIZE);

const guessWc = (el) => {
  const e = (el || "").toUpperCase();
  if (e.includes("QUILTING") || e.includes("LAMINASI")) return "quilting & single needle";
  if (e.includes("EMBRO")) return "embroidery";
  if (e.includes("COILING") || e.includes("COILER") || e.includes("ASSEMBLER")) return "coiler & assembler tembak pocket";
  if (e.includes("TAPE EDGE")) return "tape edge & jahit";
  if (e.includes("PACKING") || e.includes("QC")) return "packing & roll pack";
  if (e.includes("LEM") || e.includes("PASANG") || e.includes("CUTTING LAYER")) return "persiapan layer, lem dan tembak";
  if (e.includes("JAHIT") || e.includes("OBRAS") || e.includes("CUTTING")) return "Panel & Cover sewing";
  return "";
};

const buildRowByKey = (smvAll) => {
  const m = {};
  smvAll.forEach((r) => {
    const k = `${r.jenisProduk}|${r.brand}|${r.artikel}`;
    const key = `${k}|${r.element}|${r.size}`;
    m[key] = (m[key] || 0) + (r.smv || 0);
  });
  return m;
};
const sumFor = (rowByKey, k, els, size) => {
  let s = 0;
  els.forEach((el) => { s += (rowByKey[`${k}|${el}|${size}`] || 0) + (rowByKey[`${k}|${el}|SEMUA`] || 0); });
  return round3(s);
};
const elsByCodeArt = (maps) => {
  const m = {};
  maps.forEach((x) => {
    if (!x.producesCode) return;
    const k = `${x.jenisProduk}|${x.brand}|${x.artikel}`;
    const ck = `${x.producesCode}@@${k}`;
    (m[ck] = m[ck] || new Set()).add(x.element);
  });
  return m;
};
const computeConflicts = (smvAll, maps, exceptions) => {
  const rowByKey = buildRowByKey(smvAll);
  const byCode = {};
  Object.entries(elsByCodeArt(maps)).forEach(([ck, els]) => {
    const idx = ck.lastIndexOf("@@");
    const code = ck.slice(0, idx), k = ck.slice(idx + 2);
    (byCode[code] = byCode[code] || []).push({ k, els: [...els] });
  });
  const sizesSeen = [...new Set(smvAll.map((r) => r.size).filter((s) => s && s !== "SEMUA"))];
  const out = [];
  Object.entries(byCode).forEach(([code, arts]) => {
    if (arts.length < 2) return;
    sizesSeen.forEach((size) => {
      const entries = arts.map((a) => ({ k: a.k, els: a.els, sum: sumFor(rowByKey, a.k, a.els, size) })).filter((e) => e.sum > 0);
      if (entries.length < 2) return;
      const vals = entries.map((e) => e.sum);
      const min = Math.min(...vals), max = Math.max(...vals);
      if (max - min <= EPS) return;
      const id = `${code}|${size}`;
      out.push({ id, code, size, entries, min, max, deltaPct: round3(((max - min) / min) * 100), exception: exceptions.find((x) => x.id === id) || null });
    });
  });
  return out.sort((a, b) => b.deltaPct - a.deltaPct);
};
const auditSharedCodes = async (codes, sizes) => {
  if (!codes.length || !sizes.length) return [];
  const [smvAll, mapsAll] = await Promise.all([getAll("smv"), getAll("elemMap")]);
  const rowByKey = buildRowByKey(smvAll);
  const byCode = {};
  Object.entries(elsByCodeArt(mapsAll)).forEach(([ck, els]) => {
    const idx = ck.lastIndexOf("@@");
    const code = ck.slice(0, idx), k = ck.slice(idx + 2);
    if (!codes.includes(code)) return;
    (byCode[code] = byCode[code] || []).push({ k, els: [...els] });
  });
  const out = [];
  Object.entries(byCode).forEach(([code, arts]) => {
    if (arts.length < 2) return;
    sizes.forEach((size) => {
      const entries = arts.map((a) => ({ k: a.k, sum: sumFor(rowByKey, a.k, a.els, size) })).filter((e) => e.sum > 0);
      if (entries.length < 2) return;
      const vals = entries.map((e) => e.sum);
      if (Math.max(...vals) - Math.min(...vals) <= EPS) return;
      out.push({ code, size, entries });
    });
  });
  return out;
};

export default function SmvDatabase() {
  const [articles, setArticles] = useState([]);
  const [pics, setPics] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [sizeMasters, setSizeMasters] = useState([]);
  const [comps, setComps] = useState([]);
  const [links, setLinks] = useState([]);
  const [maps, setMaps] = useState([]);
  const [rows, setRows] = useState([]);
  const [lib, setLib] = useState([]);
  const [allSmv, setAllSmv] = useState([]);
  const [exceptions, setExceptions] = useState([]);

  const [kat, setKat] = usePageState("smv.kat", "");
  const [jenis, setJenis] = usePageState("smv.jenis", "");
  const [brand, setBrand] = usePageState("smv.brand", "");
  const [artikel, setArtikel] = usePageState("smv.artikel", "");
  const [size, setSize] = usePageState("smv.size", DEFAULT_BASE_SIZE);

  const [dKat, setDKat] = useState("");
  const [dJenis, setDJenis] = useState("");
  const [dBrand, setDBrand] = useState("");
  const [dArtikel, setDArtikel] = useState("");
  const [dSize, setDSize] = useState(DEFAULT_BASE_SIZE);
  const [dRows, setDRows] = useState([]);

  const [tab, setTab] = usePageState("smv.tab", "input");

  const refreshGlobal = async () => {
    setAllSmv(await getAll("smv"));
    setExceptions(await getAll("codeExceptions").catch(() => []));
    setMaps(await getAll("elemMap"));
  };

  useEffect(() => {
    (async () => {
      setArticles(await getAll("articles"));
      setPics((await getAll("pics")).filter((p) => p.active));
      setWcs((await getAll("workcenters")).filter((w) => w.active));
      setSizeMasters(await getAll("sizeMasters"));
      setComps(await getAll("components"));
      setLinks(await getAll("bomLinks"));
      setMaps(await getAll("elemMap"));
      setAllSmv(await getAll("smv"));
      setExceptions(await getAll("codeExceptions").catch(() => []));
    })();
  }, []);

  useEffect(() => { refreshGlobal(); }, [tab]);
  useEffect(() => { (async () => setRows(artikel ? await getWhere("smv", "artikel", artikel) : []))(); }, [artikel]);
  useEffect(() => { (async () => setDRows(dArtikel ? await getWhere("smv", "artikel", dArtikel) : []))(); }, [dArtikel]);

  const reload = () => artikel && getWhere("smv", "artikel", artikel).then(setRows);
  const reloadMaps = () => getAll("elemMap").then(setMaps);
  const loadLib = async () => { if (!lib.length) setLib([...new Set((await getAll("smv")).map((r) => r.element))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))); };

  const conflicts = useMemo(() => computeConflicts(allSmv, maps, exceptions), [allSmv, maps, exceptions]);
  const activeConflicts = conflicts.filter((c) => !c.exception);

  const jenisOpts = [...new Set(articles.filter((a) => a.kategori === kat).map((a) => a.jenisProduk))];
  const brandOpts = [...new Set(articles.filter((a) => a.jenisProduk === jenis).map((a) => a.brand))];
  const artikelObj = articles.find((a) => a.namaArtikel === artikel && a.jenisProduk === jenis && a.brand === brand);
  const globalCode = artikelObj?.globalCode || "";

  const profile = useMemo(() => findSizeProfile(sizeMasters, kat, jenis), [sizeMasters, kat, jenis]);
  const sizes = useMemo(() => sizesOfProfile(profile), [profile]);
  const baseSize = useMemo(() => baseOfProfile(profile), [profile]);

  const levelOf = useMemo(() => {
    const parent = {};
    links.forEach((l) => { parent[l.child] = l.parent; });
    const memo = {};
    const calc = (code, depth) => {
      if (memo[code] !== undefined) return memo[code];
      if (depth > 12) return 0;
      const p = parent[code];
      const v = !p ? 0 : 1 + calc(p, depth + 1);
      memo[code] = v;
      return v;
    };
    return (code) => calc(code, 0);
  }, [links]);

  const compOptions = useMemo(() => {
    if (!globalCode) return [];
    const childMap = {};
    links.forEach((l) => { (childMap[l.parent] = childMap[l.parent] || []).push(l.child); });
    const isChild = new Set(links.map((l) => l.child));
    const roots = comps.filter((c) => c.id.startsWith(globalCode) && !isChild.has(c.id)).map((c) => c.id);
    const pool = roots.length ? roots : comps.filter((c) => c.id.startsWith(globalCode)).map((c) => c.id);
    const out = [];
    const walk = (code, path) => {
      if (path.has(code) || out.length > 2000) return;
      out.push({ code, level: levelOf(code) });
      (childMap[code] || []).forEach((ch) => walk(ch, new Set([...path, code])));
    };
    pool.forEach((r) => walk(r, new Set()));
    return out.sort((a, b) => a.level - b.level || a.code.localeCompare(b.code));
  }, [comps, links, globalCode, levelOf]);

  const compSet = useMemo(() => new Set(comps.map((c) => c.id)), [comps]);

  const mapOf = useMemo(() => {
    const m = {};
    maps.filter((x) => low(x.jenisProduk) === low(jenis) && low(x.brand) === low(brand) && low(x.artikel) === low(artikel))
      .forEach((x) => { m[x.element] = x.producesCode; });
    return m;
  }, [maps, jenis, brand, artikel]);

  const matchJob = (r, jp, br, ar, sz) =>
    low(r.jenisProduk) === low(jp) && low(r.brand) === low(br) && low(r.artikel) === low(ar) &&
    (r.size === sz || r.size === "SEMUA");

  const jobRows = useMemo(() => {
    let f = rows.filter((r) => matchJob(r, jenis, brand, artikel, size));
    if (f.length === 0) f = rows.filter((r) => matchJob(r, jenis, brand, artikel, DEFAULT_BASE_SIZE));
    return f.sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
  }, [rows, jenis, brand, artikel, size]);

  const availableSizes = useMemo(() => {
    if (!artikel) return [];
    return [...new Set(rows.filter((r) => low(r.jenisProduk) === low(jenis) && low(r.brand) === low(brand) && low(r.artikel) === low(artikel)).map((r) => r.size))];
  }, [rows, jenis, brand, artikel]);

  const totalSMV = round3(jobRows.reduce((s, r) => s + (r.smv || 0), 0));

  const dJenisOpts = [...new Set(articles.filter((a) => a.kategori === dKat).map((a) => a.jenisProduk))];
  const dBrandOpts = [...new Set(articles.filter((a) => a.jenisProduk === dJenis).map((a) => a.brand))];
  const dProfile = useMemo(() => findSizeProfile(sizeMasters, dKat, dJenis), [sizeMasters, dKat, dJenis]);
  const dSizes = useMemo(() => sizesOfProfile(dProfile), [dProfile]);
  const dBaseSize = useMemo(() => baseOfProfile(dProfile), [dProfile]);

  const dJobRows = useMemo(() => {
    let f = dRows.filter((r) => matchJob(r, dJenis, dBrand, dArtikel, dSize));
    if (f.length === 0) f = dRows.filter((r) => matchJob(r, dJenis, dBrand, dArtikel, DEFAULT_BASE_SIZE));
    return f.sort((a, b) => a.element.localeCompare(b.element, undefined, { numeric: true }));
  }, [dRows, dJenis, dBrand, dArtikel, dSize]);

  const dTotalSMV = round3(dJobRows.reduce((s, r) => s + (r.smv || 0), 0));

  return (
    <div>
      <PageHeader icon="️" title="SMV Database"
        tabs={[
          { id: "input", label: "Input", active: tab === "input", onClick: () => setTab("input") },
          { id: "proses", label: "Detail Proses", active: tab === "proses", onClick: () => setTab("proses") },
          { id: "wasit", label: "Audit Kode BOM", active: tab === "wasit", onClick: () => setTab("wasit") },
        ]} />
      {tab === "input" ? (
        <InputTab
          kat={kat} setKat={setKat} jenis={jenis} setJenis={setJenis} brand={brand} setBrand={setBrand}
          artikel={artikel} setArtikel={setArtikel} size={size} setSize={setSize}
          jenisOpts={jenisOpts} brandOpts={brandOpts} articles={articles} globalCode={globalCode}
          pics={pics} wcs={wcs} jobRows={jobRows} totalSMV={totalSMV} reload={reload} loadLib={loadLib} lib={lib}
          sizes={sizes} baseSize={baseSize} sizeMasters={sizeMasters} profile={profile} availableSizes={availableSizes}
          compOptions={compOptions} compSet={compSet} levelOf={levelOf} mapOf={mapOf} maps={maps} reloadMaps={reloadMaps}
          comps={comps} links={links} onGlobalChanged={refreshGlobal}
        />
      ) : tab === "proses" ? (
        <DetailProsesTab
          kat={dKat} setKat={setDKat} jenis={dJenis} setJenis={setDJenis} brand={dBrand} setBrand={setDBrand}
          artikel={dArtikel} setArtikel={setDArtikel} size={dSize} setSize={setDSize}
          jenisOpts={dJenisOpts} brandOpts={dBrandOpts} articles={articles}
          jobRows={dJobRows} totalSMV={dTotalSMV} wcs={wcs} sizes={dSizes} baseSize={dBaseSize}
        />
      ) : (
        <WasitTab conflicts={conflicts} allSmv={allSmv} onDone={refreshGlobal} />
      )}
    </div>
  );
}

function WasitTab({ conflicts, allSmv, onDone }) {
  const { user } = useAuth();
  const [winner, setWinner] = useState({});
  const [showEx, setShowEx] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = conflicts.filter((c) => (showEx ? true : !c.exception));

  const applyWinner = async (c) => {
    const wk = winner[c.id];
    if (!wk) return alert("Pilih dulu artikel pemenang (standar yang benar).");
    const w = c.entries.find((e) => e.k === wk);
    if (!w || w.sum <= 0) return alert("Standar pemenang tidak valid.");
    if (!window.confirm(`Samakan semua artikel ke standar ${wk.split("|")[2]} (${w.sum} mnt) untuk kode ${c.code} @ ${c.size}?\nBaris artikel lain akan diskalakan proporsional (semua size).`)) return;
    setBusy(true);
    try {
      let totalUpdated = 0;
      for (const e of c.entries) {
        if (e.k === wk || e.sum <= 0) continue;
        const factor = w.sum / e.sum;
        const [jp, br, ar] = e.k.split("|");
        const targets = allSmv.filter((r) =>
          low(r.jenisProduk) === low(jp) && low(r.brand) === low(br) && low(r.artikel) === low(ar) &&
          e.els.includes(r.element)
        );
        const upd = targets.map((r) => {
          const newSmv = round3((r.smv || 0) * factor);
          return {
            ...r,
            docId: r.docId || r.id,
            ot: round3((r.ot || 0) * factor),
            bt: round3((r.bt || 0) * factor),
            smv: newSmv,
            output: round3(outputPerHour(newSmv)),
            revisedByWasit: true,
            updatedAt: new Date().toISOString(),
            updatedBy: user?.name || "Unknown",
          };
        });
        if (upd.length) {
          await batchUpsert("smv", upd, "docId");
          totalUpdated += upd.length;
        }
      }
      await onDone();
      alert(`Berhasil! ${totalUpdated} baris SMV disamakan ke standar pemenang.`);
    } catch (e) {
      console.error("applyWinner error:", e);
      alert("Gagal menyamakan: " + e.message);
    }
    setBusy(false);
  };

  const toggleEx = async (c, note) => {
    if (c.exception) await removeDoc("codeExceptions", c.id);
    else await saveDoc("codeExceptions", c.id, { code: c.code, size: c.size, note: note || "Dibiarkan berbeda secara sengaja", createdAt: new Date().toISOString(), createdBy: user?.name || "Unknown" });
    onDone();
  };

  return (
    <div className="bg-white rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div>
          <h3 className="font-bold text-slate-700">Audit Kode BOM</h3>
          <p className="text-xs text-slate-500">Kebijakan: <b>1 kode komponen = 1 waktu standar</b>, di artikel mana pun. Daftar ini menampilkan kode yang waktunya berbeda antar artikel (per size).</p>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
          <input type="checkbox" checked={showEx} onChange={(e) => setShowEx(e.target.checked)} /> Tampilkan yang di-exception
        </label>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-green-700 font-semibold py-6 text-center">Tidak ada konflik waktu antar artikel. Semua shared code konsisten!</p>
      ) : (
        <div className="overflow-auto max-h-[65vh] border rounded">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 sticky top-0">
              <tr>{["Kode", "Size", "Δ%", "Waktu per artikel (pilih pemenang)", "Aksi"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className={`border-t ${c.exception ? "bg-slate-50 opacity-70" : "hover:bg-amber-50"}`}>
                  <td className="px-3 py-1.5 font-mono font-bold">{c.code}</td>
                  <td className="px-3 py-1.5">{c.size}</td>
                  <td className="px-3 py-1.5"><span className={`px-2 py-0.5 rounded text-xs font-bold ${c.deltaPct > 5 ? "bg-red-100 text-red-700" : "bg-yellow-100 text-yellow-700"}`}>{c.deltaPct}%</span></td>
                  <td className="px-3 py-1.5">
                    <div className="flex flex-wrap gap-2">
                      {c.entries.map((e) => (
                        <label key={e.k} className={`flex items-center gap-1 text-xs border rounded px-2 py-1 cursor-pointer ${winner[c.id] === e.k ? "bg-green-100 border-green-400 font-bold" : "bg-white border-slate-200"}`}>
                          <input type="radio" name={`w-${c.id}`} checked={winner[c.id] === e.k} onChange={() => setWinner({ ...winner, [c.id]: e.k })} />
                          {e.k.split("|")[2]}: <b className="text-amber-700">{e.sum}</b> mnt
                        </label>
                      ))}
                    </div>
                    {c.exception && <div className="text-[11px] text-slate-500 mt-1">Exception: {c.exception.note} · oleh {c.exception.createdBy}</div>}
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    <button disabled={busy} onClick={() => applyWinner(c)} className="bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-slate-900 rounded px-2 py-1 text-xs font-bold mr-2">Samakan</button>
                    <button onClick={() => toggleEx(c, window.prompt("Alasan exception (opsional):") || undefined)} className="border rounded px-2 py-1 text-xs">{c.exception ? "Buka Exception" : "Exception"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500 mt-3">💡 "Samakan" menskalakan proporsional semua baris elemen artikel yang kalah (semua size & source), sehingga totalnya persis sama dengan standar pemenang. Relasi K/P antar size tetap terjaga.</p>
    </div>
  );
}

function InputTab({ kat, setKat, jenis, setJenis, brand, setBrand, artikel, setArtikel, size, setSize, jenisOpts, brandOpts, articles, globalCode, pics, wcs, jobRows, totalSMV, reload, loadLib, lib, sizes, baseSize, sizeMasters, profile, availableSizes, compOptions, compSet, levelOf, mapOf, maps, reloadMaps, comps, links, onGlobalChanged }) {
  const { user } = useAuth();
  const [element, setElement] = useState("");
  const [tag, setTag] = useState("");
  const [compCode, setCompCode] = useState("");
  const [pic, setPic] = useState("");
  const [wcId, setWcId] = useState("");
  const [cycles, setCycles] = useState(["", "", "", "", ""]);
  const [rating, setRating] = useState(100);
  const [allowType, setAllowType] = useState("WC");
  const [allow, setAllow] = useState(10);
  const [jenisWaktu, setJenisWaktu] = useState("P");
  const [genSizes, setGenSizes] = useState(false);
  const [editKey, setEditKey] = useState(null);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState({});
  const [bulkPic, setBulkPic] = useState("");
  const [bulkWc, setBulkWc] = useState("");
  const [showOpc, setShowOpc] = useState(true);

  const [oKat, setOKat] = useState("");
  const [oJenis, setOJenis] = useState("");
  const [oBrand, setOBrand] = useState("");
  const [oArtikel, setOArtikel] = useState("");
  const [oSize, setOSize] = useState("");
  const [oL0, setOL0] = useState("");
  const [oPic, setOPic] = useState("");
  const [oAllowType, setOAllowType] = useState("WC");
  const [oNo, setONo] = useState("");
  const [oEl, setOEl] = useState("");
  const [oWc, setOWc] = useState("");
  const [oWt, setOWt] = useState("");
  const [oBag, setOBag] = useState("");
  const [oSt, setOSt] = useState("");
  const [oTag, setOTag] = useState("");
  const [oJw, setOJw] = useState("");
  const [oLvl, setOLvl] = useState("");
  const [oPar, setOPar] = useState("");
  const [ambQueue, setAmbQueue] = useState([]);

  const [historyData, setHistoryData] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [historyTitle, setHistoryTitle] = useState("");
  const formRef = useRef(null);

  useEffect(() => { setTag(""); setCompCode(""); }, [artikel]);

  const oProfile = useMemo(() => findSizeProfile(sizeMasters, oKat, oJenis), [sizeMasters, oKat, oJenis]);
  const oSizes = useMemo(() => sizesOfProfile(oProfile), [oProfile]);
  const oBase = useMemo(() => baseOfProfile(oProfile), [oProfile]);

  const parentOf = useMemo(() => { const m = {}; links.forEach((l) => { m[l.child] = l.parent; }); return m; }, [links]);
  const childMap = useMemo(() => { const m = {}; links.forEach((l) => { (m[l.parent] = m[l.parent] || []).push(l.child); }); return m; }, [links]);
  const rootOf = (code) => { let c = code, g = 0; while (parentOf[c] && g < 12) { c = parentOf[c]; g++; } return c; };
  const subtreeOf = (root) => {
    const out = new Set(); const stack = [root]; let g = 0;
    while (stack.length && g < 500) { const c = stack.pop(); g++; if (out.has(c)) continue; out.add(c); (childMap[c] || []).forEach((ch) => stack.push(ch)); }
    return out;
  };
  const rootsForArtikel = (nama, jp, br) => {
    const a = articles.find((x) => x.namaArtikel === nama && x.jenisProduk === jp && x.brand === br);
    const g = a?.globalCode || "";
    if (!g) return [];
    return comps.filter((c) => c.id.startsWith(g) && !parentOf[c.id]).map((c) => c.id);
  };
  const oRoots = useMemo(() => {
    const a = articles.find((x) => x.namaArtikel === oArtikel && x.jenisProduk === oJenis && x.brand === oBrand);
    const g = a?.globalCode || "";
    if (!g) return [];
    return comps.filter((c) => c.id.startsWith(g) && !parentOf[c.id]).map((c) => c.id);
  }, [articles, comps, parentOf, oArtikel, oJenis, oBrand]);
  const oL0Anchor = oL0 || oRoots[0] || "";
  const oSubtree = useMemo(() => (oL0Anchor ? subtreeOf(oL0Anchor) : null), [oL0Anchor, childMap]);
  const l0Mismatch = !!(oArtikel && oL0 && oRoots.length && !oRoots.includes(oL0));
  const oCompOptions = useMemo(() => {
    const pool = oSubtree
      ? comps.filter((c) => oSubtree.has(c.id))
      : comps.filter((c) => { const a = articles.find((x) => x.namaArtikel === oArtikel && x.jenisProduk === oJenis && x.brand === oBrand); return a?.globalCode && c.id.startsWith(a.globalCode); });
    return pool.map((c) => ({ code: c.id, level: levelOf(c.id) })).sort((a, b) => a.level - b.level || a.code.localeCompare(b.code));
  }, [comps, oSubtree, oArtikel, oJenis, oBrand, articles, levelOf]);

  const pages = Math.max(1, Math.ceil(jobRows.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const view = jobRows.slice(cur * PAGE, cur * PAGE + PAGE);
  const selRows = Object.values(sel);
  const curWc = wcs.find((w) => w.id === wcId);

  const sugg = useMemo(() => { const q = element.trim().toLowerCase(); if (!q || q.length < 2) return []; return lib.filter((n) => n.toLowerCase().includes(q) && n.toLowerCase() !== q).slice(0, 8); }, [element, lib]);
  const wcSugg = useMemo(() => { const q = oWc.trim().toLowerCase(); if (!q || q.length < 2) return []; return wcs.filter((w) => w.name.toLowerCase().includes(q)).slice(0, 6); }, [oWc, wcs]);

  const resolveFrom = (options, t) => {
    const q = (t || "").trim().toUpperCase();
    if (!q) return { status: "empty", options: [] };
    const opts = options.filter((o) => o.code.startsWith(q));
    if (opts.length === 1) return { status: "unique", code: opts[0].code, level: opts[0].level, options: opts };
    if (opts.length > 1) return { status: "multi", options: opts };
    return { status: "unknown", options: [] };
  };
  const learnedFor = (t, forArtikel) => {
    const q = (t || "").trim().toUpperCase();
    if (!q) return "";
    const rowsM = maps.filter((m) => m.artikel === forArtikel && (m.producesCode || "").startsWith(q));
    rowsM.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    return rowsM[0]?.producesCode || "";
  };
  const filterOpts = (opts, lvl, par) => opts.filter((o) => {
    if (lvl !== "" && lvl != null && o.level !== Number(lvl)) return false;
    if (par) { const pc = parentOf[o.code] || ""; const ok = par.length > 3 ? pc.startsWith(par) : tagOf(pc) === par; if (!ok) return false; }
    return true;
  });
  const onTagChange = (v) => {
    const up = v.toUpperCase().slice(0, 2);
    setTag(up);
    const r = resolveFrom(compOptions, up);
    if (r.status === "unique") setCompCode(r.code);
    else if (r.status === "multi") { const L = learnedFor(up, artikel); setCompCode(r.options.some((o) => o.code === L) ? L : ""); }
    else setCompCode("");
  };
  const res = resolveFrom(compOptions, tag);
  const resolveForRow = (raw, lvl, par) => {
    const v = (raw || "").trim().toUpperCase();
    if (!v) return { code: "", amb: false, unk: false };
    if (v.length > 3) { const ok = compSet.has(v) && (!oSubtree || oSubtree.has(v)); return ok ? { code: v, amb: false, unk: false } : { code: "", amb: false, unk: true }; }
    const base = resolveFrom(oCompOptions, v);
    if (base.status === "unique") return { code: base.code, amb: false, unk: false };
    if (base.status === "multi") {
      let opts = base.options;
      const f = filterOpts(opts, lvl, par);
      if (f.length === 1) return { code: f[0].code, amb: false, unk: false };
      if (f.length > 1) opts = f;
      const L = learnedFor(v, oArtikel);
      if (L && opts.some((o) => o.code === L)) return { code: L, amb: false, unk: false };
      return { code: "", amb: true, unk: false, options: opts, tag: v };
    }
    return { code: "", amb: false, unk: true };
  };
  const onOArtikelChange = (nama) => { setOArtikel(nama); const rs = rootsForArtikel(nama, oJenis, oBrand); setOL0(rs[0] || ""); };
  const onOL0Change = (v) => {
    const up = v.toUpperCase(); setOL0(up);
    const code = up.trim(); if (!code) return;
    const comp = comps.find((c) => c.id === code) || comps.find((c) => c.id.startsWith(code)); if (!comp) return;
    const root = rootOf(comp.id);
    const art = articles.find((a) => a.globalCode && root.startsWith(a.globalCode));
    if (art) { setOKat(art.kategori); setOJenis(art.jenisProduk); setOBrand(art.brand); setOArtikel(art.namaArtikel); setOL0(root); const ps = parseSize(root); if (ps) setOSize(ps); }
  };

  const ot = round3(avgOT(cycles));
  const bt = round3(basicTime(ot, rating));
  const smv = round3(calcSMV(bt, allow));
  const wcName = (id) => (wcs.find((w) => w.id === id) || {}).name || "—";
  const onWc = (id) => { setWcId(id); const wc = wcs.find((w) => w.id === id); if (wc) { setAllowType("WC"); setAllow(wc.allowance ?? 10); } };
  const toggle = (r) => setSel((s) => { const n = { ...s }; if (n[r.id]) delete n[r.id]; else n[r.id] = r; return n; });
  const toggleAll = () => setSel((s) => { const all = view.every((r) => s[r.id]); const n = { ...s }; view.forEach((r) => { if (all) delete n[r.id]; else n[r.id] = r; }); return n; });
  const applyBulk = async (patchObj) => { await batchUpsert("smv", selRows.map((r) => ({ ...r, ...patchObj, docId: r.id })), "docId"); setSel({}); reload(); onGlobalChanged(); };
  const bulkAllowWc = async () => { await batchUpsert("smv", selRows.map((r) => { const wc = wcs.find((w) => w.id === r.wcId); return { ...r, allowanceType: "WC", allowance: wc?.allowance ?? r.allowance ?? 0, docId: r.id }; }), "docId"); setSel({}); reload(); };
  const bulkDelete = async () => { if (!window.confirm(`Hapus ${selRows.length} elemen?`)) return; for (const r of selRows) await removeDoc("smv", r.id); setSel({}); reload(); onGlobalChanged(); };
  const openHistory = async (r) => { const history = await getWhere("smv_history", "originalId", r.id); setHistoryData(history.sort((a, b) => (b.archivedAt || "").localeCompare(a.archivedAt || ""))); setHistoryTitle(r.element); setShowHistory(true); };
  const fillFrom = (r) => {
    setElement(r.element); setPic(r.pic || ""); setWcId(r.wcId || "");
    const code = mapOf[r.element] || ""; setCompCode(code); setTag(tagOf(code));
    const c = [...(r.cycles || [])].slice(0, 5).map((x) => x || ""); while (c.length < 5) c.push(""); setCycles(c);
    setRating(r.rating || 100); setAllowType(r.allowanceType || "WC"); setAllow(r.allowance ?? 10); setJenisWaktu(r.jenisWaktu || "P");
    if (r.size) setSize(r.size); setEditKey(r.id);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const writeMap = async (el, code) => {
    const mapId = slug(`${jenis}|${brand}|${artikel}|${el}`);
    try {
      if (code) await saveDoc("elemMap", mapId, { jenisProduk: jenis, brand, artikel, element: el, producesCode: code, updatedAt: new Date().toISOString() });
      else await removeDoc("elemMap", mapId);
    } catch (e) { console.error("elemMap:", e); }
    reloadMaps();
  };
  const generateOtherSizes = (baseDoc, profileUsed) => {
    const list = sizesOfProfile(profileUsed);
    const base = baseOfProfile(profileUsed);
    if (list.length < 2 || baseDoc.size !== base) return [];
    return list.filter((s) => s !== base).map((s) => {
      const m = baseDoc.jenisWaktu === "K" ? 1 : multiplierFor(s, base);
      return { ...baseDoc, size: s, ot: round3(baseDoc.ot * m), bt: round3(baseDoc.bt * m), smv: round3(baseDoc.smv * m), output: round3(outputPerHour(baseDoc.smv * m)), source: "ESTIMATED", docId: keyOf({ ...baseDoc, size: s }) };
    });
  };

  const save = async () => {
    if (!artikel || !element.trim()) return alert("Pilih artikel & isi elemen kerja!");
    const el = element.trim();
    const newKey = keyOf({ kategori: kat, jenisProduk: jenis, brand, artikel, size, element: el });
    if (editKey) {
      const oldDoc = await getDocById("smv", editKey);
      if (oldDoc) await saveDoc("smv_history", `${editKey}_${Date.now()}`, { ...oldDoc, archivedAt: new Date().toISOString(), archivedBy: user?.name || "Unknown", originalId: editKey });
    }
    const base = {
      kategori: kat, jenisProduk: jenis, brand, artikel, globalCode, element: el, pic, wcId,
      cycles: cycles.map(Number), rating: Number(rating), allowanceType: allowType, allowance: Number(allow),
      ot, bt, smv, output: round3(outputPerHour(smv)), source: "MEASURED", jenisWaktu,
      updatedAt: new Date().toISOString(), updatedBy: user?.name || "Unknown",
    };
    if (editKey && editKey !== newKey) await removeDoc("smv", editKey);
    const toSave = [{ ...base, size, docId: newKey }];
    if (genSizes) toSave.push(...generateOtherSizes({ ...base, size }, profile));
    await batchUpsert("smv", toSave, "docId");
    await writeMap(el, compCode);
    setElement(""); setTag(""); setCompCode(""); setCycles(["", "", "", "", ""]); setWcId(""); setEditKey(null); setJenisWaktu("P");
    reload(); onGlobalChanged();
    if (compCode) {
      const warns = await auditSharedCodes([compCode], [size]);
      if (warns.length) alert(`Perhatian: kode ${compCode} sekarang punya waktu BERBEDA antar artikel (@ ${size}).\nBuka tab Audit Kode BOM untuk menyamakan ke satu standar.`);
    }
  };

  const autoWc = async () => {
    const targets = jobRows.filter((r) => !r.wcId);
    if (!targets.length) return alert("Semua elemen sudah punya WC.");
    const upd = [];
    targets.forEach((r) => { const name = guessWc(r.element); const wc = wcs.find((w) => (w.name || "").toLowerCase() === name.toLowerCase()); if (wc) upd.push({ ...r, wcId: wc.id, allowanceType: "WC", allowance: wc.allowance ?? r.allowance ?? 0, docId: r.id }); });
    if (!upd.length) return alert("Tidak ada yang cocok.");
    await batchUpsert("smv", upd, "docId"); reload(); onGlobalChanged();
    alert(`${upd.length} elemen di-assign WC + allowance.`);
  };

  const zipArr = (lines, n, dflt) => lines.length === 0 ? Array(n).fill(dflt) : lines.length === 1 ? Array(n).fill(lines[0]) : lines;
  const rawLinesOf = (t) => (t || "").split(/\r?\n/).map((s) => s.trim());
  const zipOpt = (text, n, dflt) => {
    const raw = rawLinesOf(text).map((s) => (s === "-" || s === "*" ? "" : s));
    const filled = raw.filter(Boolean);
    if (raw.length === n) return raw.map((s) => s || dflt);
    if (filled.length === 1) return Array(n).fill(filled[0]);
    if (filled.length === 0) return Array(n).fill(dflt);
    return null;
  };
  const colsFromTextareas = (n) => {
    const jw = zipOpt(oJw, n, "P");
    const lvl = zipOpt(oLvl, n, "");
    const par = zipOpt(oPar, n, "");
    if (!jw) { alert(`Baris tidak cocok: Elemen ${n} vs Jenis Waktu ${rawLinesOf(oJw).length}.`); return null; }
    if (!lvl) { alert(`Baris tidak cocok: Elemen ${n} vs Level ${rawLinesOf(oLvl).length}.`); return null; }
    if (!par) { alert(`Baris tidak cocok: Elemen ${n} vs Tag Induk ${rawLinesOf(oPar).length}.`); return null; }
    return {
      no: zipArr(linesOf(oNo), n, ""), nama: zipArr(linesOf(oEl), n, ""), wc: zipArr(linesOf(oWc), n, ""),
      wt: zipArr(linesOf(oWt), n, ""), bag: zipArr(linesOf(oBag), n, ""), st: zipArr(linesOf(oSt), n, ""),
      tag: zipArr(linesOf(oTag), n, ""), jw, lvl, par,
    };
  };
  const colsFromParsed = (rowsP) => ({
    no: rowsP.map((r) => r.no), nama: rowsP.map((r) => r.nama), wc: rowsP.map((r) => r.wc),
    wt: rowsP.map((r) => r.waktu), bag: rowsP.map((r) => r.bagian), st: rowsP.map((r) => r.stasiun),
    tag: rowsP.map((r) => r.tag), jw: rowsP.map((r) => (r.jw && r.jw !== "-" ? r.jw : "P")),
    lvl: rowsP.map((r) => (r.level && r.level !== "-" ? r.level : "")), par: rowsP.map((r) => (r.induk && r.induk !== "-" ? r.induk : "")),
  });
  const buildOpc = (cols) => {
    const n = cols.nama.length;
    const finalSize = oSize || oBase;
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = parseFloat(String(cols.wt[i] || "").replace(",", ".")) || 0;
      const no = (cols.no[i] || "").trim().toUpperCase();
      const nama = (cols.nama[i] || "").trim().toUpperCase();
      if (!nama) continue;
      const el = no ? `${no} - ${nama}` : nama;
      let finalWcId = "";
      const wcInput = (cols.wc[i] || "").trim();
      if (wcInput) { const found = wcs.find((w) => w.name.toLowerCase() === wcInput.toLowerCase()); if (found) finalWcId = found.id; }
      if (!finalWcId) { const gName = guessWc(el) || guessWc(`${nama} ${cols.st[i] || ""}`); const found = wcs.find((w) => (w.name || "").toLowerCase() === gName.toLowerCase()); if (found) finalWcId = found.id; }
      const wc = finalWcId ? wcs.find((w) => w.id === finalWcId) : null;
      const allowV = wc ? (wc.allowance ?? 0) : (oAllowType === "WC" ? 10 : (ALLOWANCE_DEFAULTS.find((a) => a.id === oAllowType)?.pct || 12));
      const btV = round3(t);
      const smvV = round3(calcSMV(btV, allowV));
      const rz = resolveForRow(cols.tag[i], (cols.lvl[i] || "").trim(), (cols.par[i] || "").trim().toUpperCase());
      const jwRaw = (cols.jw[i] || "P").trim().toUpperCase();
      const jw = jwRaw === "K" ? "K" : "P";
      out.push({
        code: rz.code, amb: rz.amb, unk: rz.unk,
        ambInfo: rz.amb ? { element: el, tag: rz.tag, options: rz.options || [], jenis: oJenis, brand: oBrand, artikel: oArtikel } : null,
        doc: {
          kategori: oKat, jenisProduk: oJenis, brand: oBrand, artikel: oArtikel, globalCode, size: finalSize,
          element: el, pic: oPic || "", wcId: finalWcId,
          cycles: t ? [t] : [], rating: 100, allowanceType: wc ? "WC" : oAllowType, allowance: allowV,
          ot: btV, bt: btV, smv: smvV, output: round3(outputPerHour(smvV)), source: "OPC",
          opcNo: no, opcBagian: (cols.bag[i] || "").toUpperCase(), opcStation: (cols.st[i] || "").toUpperCase(),
          jenisWaktu: jw, updatedAt: new Date().toISOString(), updatedBy: user?.name || "Unknown",
          docId: keyOf({ jenisProduk: oJenis, brand: oBrand, artikel: oArtikel, size: finalSize, element: el }),
        },
      });
    }
    return out;
  };
  const commitOpc = async (pairs) => {
    if (!pairs.length) return { n: 0, mapped: 0, amb: 0, unk: 0, gen: 0, warns: [] };
    await batchUpsert("smv", pairs.map((p) => p.doc), "docId");
    const genRows = [];
    pairs.forEach((p) => { const d = p.doc; const prof = findSizeProfile(sizeMasters, d.kategori, d.jenisProduk); genRows.push(...generateOtherSizes(d, prof)); });
    if (genRows.length) await batchUpsert("smv", genRows, "docId");
    const mapRows = []; let amb = 0, unk = 0; const newQueue = []; const mappedCodes = [];
    pairs.forEach((p) => {
      if (p.amb) { amb++; if (p.ambInfo) newQueue.push({ ...p.ambInfo, chosen: "" }); return; }
      if (p.unk) { unk++; return; }
      if (!p.code) return;
      mappedCodes.push(p.code);
      const d = p.doc;
      mapRows.push({ docId: slug(`${d.jenisProduk}|${d.brand}|${d.artikel}|${d.element}`), jenisProduk: d.jenisProduk, brand: d.brand, artikel: d.artikel, element: d.element, producesCode: p.code, updatedAt: new Date().toISOString() });
    });
    if (mapRows.length) await batchUpsert("elemMap", mapRows, "docId");
    if (newQueue.length) setAmbQueue((q) => [...q.filter((old) => !newQueue.some((nw) => nw.element === old.element && nw.tag === old.tag)), ...newQueue]);
    reloadMaps();
    const uniqSizes = [...new Set(pairs.map((p) => p.doc.size))];
    const warns = await auditSharedCodes([...new Set(mappedCodes)], uniqSizes);
    return { n: pairs.length, mapped: mapRows.length, amb, unk, gen: genRows.length, warns };
  };
  const saveAmbQueue = async () => {
    const rowsQ = ambQueue.filter((a) => a.chosen);
    if (!rowsQ.length) return alert("Pilih minimal satu kode kandidat.");
    await batchUpsert("elemMap", rowsQ.map((a) => ({ docId: slug(`${a.jenis}|${a.brand}|${a.artikel}|${a.element}`), jenisProduk: a.jenis, brand: a.brand, artikel: a.artikel, element: a.element, producesCode: a.chosen, updatedAt: new Date().toISOString() })), "docId");
    setAmbQueue((q) => q.filter((a) => !a.chosen));
    reloadMaps(); onGlobalChanged();
    const warns = await auditSharedCodes(rowsQ.map((a) => a.chosen), [oSize || oBase]);
    if (warns.length) alert(`Mapping tersimpan.\n Tapi ${warns.length} kode shared sekarang beda waktu antar artikel — buka tab Audit Kode BOM.`);
    else alert("Mapping tersimpan! Labor langsung masuk BOM & HPP.");
  };
  const parseOpcRows = (data) => {
    const get = (r, ...ks) => { for (const k of ks) { const key = Object.keys(r).find((x) => x.toLowerCase().replace(/[^a-z0-9]/g, "") === k); if (key && String(r[key] ?? "").trim() !== "") return String(r[key]).trim(); } return ""; };
    return data.map((r) => ({
      no: get(r, "noop", "no", "op", "nomor", "nooperasi"),
      nama: get(r, "elemen", "nama", "operasi", "namaoperasi", "activity", "uraian", "deskripsi"),
      waktu: get(r, "waktu", "ct", "cycletime", "menit", "time", "timemenit"),
      bagian: get(r, "bagian", "section", "area", "bagianproses"),
      stasiun: get(r, "stasiun", "ms", "mesin", "station", "mesinstasiun"),
      tag: get(r, "tag", "tagkode", "kodekomponen", "kode", "kodebarang", "compcode", "producescode"),
      jw: get(r, "jeniswaktu", "jw", "kp", "tipe"),
      level: get(r, "level", "lv", "levelbom"),
      induk: get(r, "induk", "parent", "taginduk", "parenttag", "tagparent"),
    }));
  };
  const syncSelector = () => { setKat(oKat); setJenis(oJenis); setBrand(oBrand); setArtikel(oArtikel); if (oSize) setSize(oSize); };
  const reportOpc = (resO) => {
    let msg = `✅ ${resO.n} elemen OPC tersimpan · ${resO.mapped} mapping otomatis · ${resO.gen} baris size lain digenerate (K/P).`;
    if (resO.amb) msg += `\n⚠️ ${resO.amb} baris tag AMBIGU → pilih kodenya di panel "Resolve Tag Ambigu".`;
    if (resO.unk) msg += `\n🔴 ${resO.unk} baris tag/kode TIDAK DITEMUKAN di pohon L0 — mapping dilewati.`;
    if (resO.warns && resO.warns.length) msg += `\n🔍 ${resO.warns.length} kode shared punya waktu BERBEDA antar artikel (${resO.warns.map((w) => w.code).slice(0, 3).join(", ")}${resO.warns.length > 3 ? "…" : ""}) — samakan via tab Audit Kode BOM.`;
    alert(msg);
  };
  const onOpcFile = (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (!oArtikel) return alert("Pilih artikel di panel OPC dulu!");
    const ext = f.name.split(".").pop().toLowerCase();
    const processRows = async (rowsParsed) => { const resO = await commitOpc(buildOpc(colsFromParsed(rowsParsed))); reportOpc(resO); syncSelector(); reload(); onGlobalChanged(); };
    if (ext === "csv") Papa.parse(f, { header: true, skipEmptyLines: true, complete: (res) => processRows(parseOpcRows(res.data)) });
    else if (ext === "xlsx" || ext === "xls") {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const wb = XLSX.read(new Uint8Array(ev.target.result), { type: "array" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const grid = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        const headers = (grid[0] || []).map((h) => String(h || "").trim());
        const rowsX = grid.slice(1).map((row) => { const obj = {}; headers.forEach((h, i) => { obj[h] = row[i] || ""; }); return obj; });
        processRows(parseOpcRows(rowsX));
      };
      reader.readAsArrayBuffer(f);
    } else alert("Format tidak didukung. Gunakan .xlsx, .xls, atau .csv");
    e.target.value = "";
  };
  const nOpc = linesOf(oEl).length;
  const onOpcPaste = async () => {
    if (!oArtikel) return alert("Pilih artikel di panel OPC!");
    const els = linesOf(oEl);
    if (!els.length) return alert("Isi kolom Elemen/Nama Operasi!");
    const n = els.length;
    const wts = linesOf(oWt);
    if (wts.length && wts.length !== n && wts.length !== 1) return alert(`Baris tidak cocok: Elemen ${n} vs Waktu ${wts.length}.`);
    const tags = linesOf(oTag);
    if (tags.length && tags.length !== n && tags.length !== 1) return alert(`Baris tidak cocok: Elemen ${n} vs Tag ${tags.length}.`);
    const cols = colsFromTextareas(n);
    if (!cols) return;
    const resO = await commitOpc(buildOpc(cols));
    reportOpc(resO);
    setONo(""); setOEl(""); setOWc(""); setOWt(""); setOBag(""); setOSt(""); setOTag(""); setOJw(""); setOLvl(""); setOPar("");
    syncSelector(); reload(); onGlobalChanged();
  };
  const badge = (s) => ({ MEASURED: "bg-green-100 text-green-700", ESTIMATED: "bg-yellow-100 text-yellow-700", OPC: "bg-blue-100 text-blue-700", SKELETON: "bg-slate-200 text-slate-500" }[s] || "bg-slate-200 text-slate-500");

  return (
    <div className="space-y-4">
      <div className="bg-purple-50 border border-purple-200 rounded-xl p-4">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-bold text-purple-700">⌨️ Paste OPC (Fleksibel)</h3>
          <div className="flex items-center gap-2">
            <label className="bg-blue-500 hover:bg-blue-600 text-white rounded px-3 py-1.5 text-xs cursor-pointer font-semibold">Import File<input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onOpcFile} /></label>
            <button onClick={() => setShowOpc(!showOpc)} className="text-purple-600 text-sm font-semibold">{showOpc ? "Tutup" : "Buka"}</button>
          </div>
        </div>
        {showOpc && (
          <>
            <p className="text-xs text-purple-600 mb-3">
              Kolom <b>1 nilai</b> = semua baris · kolom <b>banyak nilai</b> = di-zip per baris (baris kosong / "-" dihitung) · Tag ambigu? isi <b>Tag Induk</b>/<b>Level</b> atau resolve di panel bawah · Size ikut Size Master per Jenis. Terdeteksi: <b>{nOpc}</b> elemen.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3 pb-3 border-b border-purple-200">
              <label className="text-xs font-semibold text-slate-600">Kategori
                <select className={inp} value={oKat} onChange={(e) => { setOKat(e.target.value); setOJenis(""); setOBrand(""); setOArtikel(""); setOSize(""); setOL0(""); }}>
                  <option value="">—</option>{[...new Set(articles.map((a) => a.kategori))].map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Jenis Produk
                <select className={inp} value={oJenis} onChange={(e) => { setOJenis(e.target.value); setOBrand(""); setOArtikel(""); setOSize(""); setOL0(""); }}>
                  <option value="">—</option>{[...new Set(articles.filter((a) => a.kategori === oKat).map((a) => a.jenisProduk))].map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Brand
                <select className={inp} value={oBrand} onChange={(e) => { setOBrand(e.target.value); setOArtikel(""); setOSize(""); setOL0(""); }}>
                  <option value="">—</option>{[...new Set(articles.filter((a) => a.jenisProduk === oJenis).map((a) => a.brand))].map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Artikel
                <select className={inp} value={oArtikel} onChange={(e) => onOArtikelChange(e.target.value)}>
                  <option value="">—</option>{articles.filter((a) => a.jenisProduk === oJenis && a.brand === oBrand).map((a) => <option key={a.id}>{a.namaArtikel}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Kode Level 0 (barang jadi)
                <input className={inp + " font-mono"} value={oL0} onChange={(e) => onOL0Change(e.target.value)} placeholder="pilih artikel → autofill · atau ketik kode → artikel autofill" />
              </label>
              <label className="text-xs font-semibold text-slate-600">Size (ikut Size Master per Jenis)
                <select className={inp} value={oSize} onChange={(e) => setOSize(e.target.value)}>
                  <option value="">— base: {oBase} —</option>{oSizes.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">PIC
                <select className={inp} value={oPic} onChange={(e) => setOPic(e.target.value)}><option value="">—</option>{pics.map((p) => <option key={p.id}>{p.name}</option>)}</select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Allowance Type
                <select className={inp} value={oAllowType} onChange={(e) => setOAllowType(e.target.value)}>
                  <option value="WC">Ikut Work Center</option>{ALLOWANCE_DEFAULTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </label>
            </div>
            {l0Mismatch && (
              <div className="mb-2 bg-amber-50 border border-amber-300 rounded p-2 text-xs text-amber-800">Kode L0 yang kamu ketik bukan root pohon artikel terpilih. Root yang benar: <b className="font-mono">{oRoots.join(", ")}</b>.</div>
            )}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <label className="text-xs font-semibold text-slate-600">No Operasi <textarea rows={4} className={inp} value={oNo} onChange={(e) => setONo(e.target.value)} placeholder={"O-1\nO-2"} /></label>
              <label className="text-xs font-semibold text-slate-600">Elemen / Nama * <textarea rows={4} className={inp} value={oEl} onChange={(e) => setOEl(e.target.value)} placeholder={"QUILTING\nOBRAS"} /></label>
              <label className="text-xs font-semibold text-slate-600 relative">Work Center (per baris)
                <textarea rows={4} className={inp} value={oWc} onChange={(e) => setOWc(e.target.value)} placeholder={"MS. QUILTING\nMS. OBRAS"} />
                {wcSugg.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border rounded shadow max-h-40 overflow-auto">
                    {wcSugg.map((w) => (<button key={w.id} type="button" className="block w-full text-left px-3 py-1.5 hover:bg-purple-50 text-xs font-semibold" onMouseDown={() => setOWc(w.name)}>{w.name} ({w.allowance}%)</button>))}
                  </div>
                )}
              </label>
              <label className="text-xs font-semibold text-slate-600">Waktu (mnt) <textarea rows={4} className={inp} value={oWt} onChange={(e) => setOWt(e.target.value)} placeholder={"3,578\n1,456"} /></label>
              <label className="text-xs font-semibold text-slate-600">Bagian <textarea rows={4} className={inp} value={oBag} onChange={(e) => setOBag(e.target.value)} placeholder={"BAGIAN ATAS"} /></label>
              <label className="text-xs font-semibold text-slate-600">Stasiun (MS.) <textarea rows={4} className={inp} value={oSt} onChange={(e) => setOSt(e.target.value)} placeholder={"MS. QUILTING"} /></label>
              <label className="text-xs font-semibold text-slate-600">Tag Kode (2 huruf) / Kode Penuh <textarea rows={4} className={inp} value={oTag} onChange={(e) => setOTag(e.target.value)} placeholder={"CM\nQP\natau QP1156708710"} /></label>
              <label className="text-xs font-semibold text-slate-600">Jenis Waktu (K / P) <textarea rows={4} className={inp} value={oJw} onChange={(e) => setOJw(e.target.value)} placeholder={"P\nK\nP"} /></label>
              <label className="text-xs font-semibold text-slate-600">Tag Induk (opsional) <textarea rows={4} className={inp} value={oPar} onChange={(e) => setOPar(e.target.value)} placeholder={"QE\nCM\n-"} /></label>
              <label className="text-xs font-semibold text-slate-600">Level (opsional) <textarea rows={4} className={inp} value={oLvl} onChange={(e) => setOLvl(e.target.value)} placeholder={"3\n2\n-"} /></label>
            </div>
            <button onClick={onOpcPaste} className="mt-3 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded px-6 py-2">Proses & Simpan OPC</button>
          </>
        )}
      </div>

      {ambQueue.length > 0 && (
        <div className="bg-white rounded-xl p-4 border-l-4 border-amber-500">
          <h3 className="font-bold text-slate-700 mb-1"> Resolve Tag Ambigu ({ambQueue.length})</h3>
          <p className="text-xs text-slate-500 mb-3">Tag punya lebih dari satu kandidat di pohon BOM. Pilihan akan <b>diingat permanen</b> per artikel.</p>
          <div className="overflow-auto max-h-[40vh] border rounded mb-3">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0"><tr>{["Elemen", "Tag", "Kandidat di Pohon", "Pilihan"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
              <tbody>
                {ambQueue.map((a, i) => (
                  <tr key={`${a.element}|${a.tag}|${i}`} className="border-t">
                    <td className="px-3 py-1.5 font-semibold">{a.element}</td>
                    <td className="px-3 py-1.5"><span className="bg-slate-200 rounded px-1 font-mono font-bold text-slate-700">{a.tag}</span></td>
                    <td className="px-3 py-1.5 text-xs text-slate-500 font-mono">{(a.options || []).map((o) => `L${o.level}:${o.code}`).join(" · ")}</td>
                    <td className="px-3 py-1.5">
                      <select className={inp} value={a.chosen} onChange={(e) => setAmbQueue((q) => q.map((x, xi) => xi === i ? { ...x, chosen: e.target.value } : x))}>
                        <option value="">— pilih kode —</option>{(a.options || []).map((o) => <option key={o.code} value={o.code}>L{o.level} · {o.code}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button onClick={saveAmbQueue} className="bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold rounded px-4 py-1.5 text-sm"> Simpan Mapping Terpilih</button>
            <button onClick={() => setAmbQueue([])} className="border rounded px-4 py-1.5 text-sm">Buang Semua</button>
          </div>
        </div>
      )}

      <div ref={formRef} className="bg-white rounded-xl p-4 border-l-4 border-amber-500">
        <h3 className="font-bold text-slate-700 mb-3">Input Elemen Kerja</h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-3 pb-3 border-b border-slate-200">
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
          <select className={inp} value={size} onChange={(e) => setSize(e.target.value)}>
            {sizes.length === 0 && <option value={size}>{size} (belum ada Size Master untuk jenis ini)</option>}
            {sizes.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <label className="text-xs font-semibold text-slate-600 col-span-2 relative">Elemen Kerja {editKey && <span className="text-blue-600">(EDIT)</span>}
            <input className={inp} value={element} onChange={(e) => setElement(e.target.value)} onFocus={loadLib} placeholder="Ketik 2 huruf untuk saran..." />
            {sugg.length > 0 && (
              <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border rounded shadow max-h-56 overflow-auto">
                {sugg.map((n) => (<button key={n} type="button" className="block w-full text-left px-3 py-1.5 hover:bg-amber-50 text-xs font-semibold" onMouseDown={() => setElement(n)}>{n}</button>))}
              </div>
            )}
          </label>
          <label className="text-xs font-semibold text-slate-600">Tag Kode (2 huruf)
            <input className={inp + " font-mono uppercase"} value={tag} maxLength={2} onChange={(e) => onTagChange(e.target.value)} placeholder="CM" />
          </label>
          <label className="text-xs font-semibold text-slate-600">Kode Komponen Hasil
            {res.status === "multi" ? (
              <select className={inp} value={compCode} onChange={(e) => setCompCode(e.target.value)}>
                <option value="">— pilih kandidat ({res.options.length}) —</option>{res.options.map((o) => <option key={o.code} value={o.code}>L{o.level} · {o.code}</option>)}
              </select>
            ) : (
              <input className={inp + " font-mono"} disabled value={res.status === "unique" ? `${res.code} (L${res.level})` : (compCode || "")} placeholder={tag ? "—" : "isi tag dulu"} />
            )}
          </label>
          <label className="text-xs font-semibold text-slate-600">PIC
            <select className={inp} value={pic} onChange={(e) => setPic(e.target.value)}><option value="">—</option>{pics.map((p) => <option key={p.id}>{p.name}</option>)}</select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Work Center
            <select className={inp} value={wcId} onChange={(e) => onWc(e.target.value)}><option value="">—</option>{wcs.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.allowance}%)</option>)}</select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Jenis Allowance
            <select className={inp} value={allowType} onChange={(e) => { const v = e.target.value; setAllowType(v); if (v === "WC") setAllow(curWc?.allowance ?? 10); else setAllow((ALLOWANCE_DEFAULTS.find((a) => a.id === v) || { pct: 12 }).pct); }}>
              <option value="WC">Ikut Work Center{curWc ? ` (${curWc.allowance}%)` : ""}</option>{ALLOWANCE_DEFAULTS.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.pct}%)</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Rating (%)<input className={inp} type="number" value={rating} onChange={(e) => setRating(e.target.value)} /></label>
          <label className="text-xs font-semibold text-slate-600">Allowance (%)<input className={inp} type="number" value={allow} onChange={(e) => setAllow(e.target.value)} /></label>
          <label className="text-xs font-semibold text-slate-600">Jenis Waktu
            <select className={inp} value={jenisWaktu} onChange={(e) => setJenisWaktu(e.target.value)}>
              <option value="P">Proporsional (P)</option><option value="K">Konstan (K)</option>
            </select>
          </label>
          {sizes.length > 1 && (
            <label className="flex items-end gap-2 text-xs font-semibold text-slate-600 pb-2">
              <input type="checkbox" checked={genSizes} onChange={(e) => setGenSizes(e.target.checked)} /> Auto-generate {sizes.length - 1} ukuran lain (K = menit sama, P = ×multiplier)
            </label>
          )}
        </div>
        <div className="text-xs mb-2">
          {res.status === "unique" && <span className="text-green-700 font-semibold">Tag {tag} → {res.code} · Level {res.level} (unik, terkunci otomatis)</span>}
          {res.status === "multi" && <span className="text-amber-700 font-semibold">Tag {tag} punya {res.options.length} kandidat di BOM artikel ini — pilih salah satu{compCode ? ` (terkunci: ${compCode})` : ""}.</span>}
          {res.status === "unknown" && <span className="text-red-600 font-semibold">Tag {tag} tidak ditemukan di BOM artikel ini — elemen tetap bisa disimpan tanpa mapping.</span>}
        </div>
        <div className="grid grid-cols-3 md:grid-cols-5 gap-2 mb-3 pt-3 border-t border-slate-200">
          {cycles.map((c, i) => (
            <label key={i} className="text-xs font-semibold text-slate-600">Cycle {i + 1} (mnt)
              <input className={inp} type="number" step="0.001" value={c} onChange={(e) => { const n = [...cycles]; n[i] = e.target.value; setCycles(n); }} />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-2">
          <div className="text-sm bg-slate-100 rounded px-3 py-1.5">OT: <b>{ot}</b> · SMV: <b className="text-amber-600">{smv}</b></div>
          <button onClick={save} className="bg-amber-500 hover:bg-amber-600 text-slate-900 font-semibold rounded px-4 py-1.5 text-sm">💾 {editKey ? "Update" : "Simpan"}</button>
          {editKey && <button onClick={() => { setEditKey(null); setElement(""); setTag(""); setCompCode(""); setCycles(["", "", "", "", ""]); setWcId(""); setJenisWaktu("P"); }} className="border rounded px-3 py-1.5 text-sm">Batal</button>}
          <button onClick={autoWc} className="bg-purple-500 hover:bg-purple-600 text-white rounded px-3 py-1.5 text-sm"> Auto-assign WC</button>
        </div>
      </div>

      {artikel ? (
        <div className="bg-white rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-bold text-slate-700">Elemen untuk {artikel} @ {size}</h3>
            <div className="text-sm font-semibold">Total SMV: <span className="text-amber-600">{totalSMV} menit</span></div>
          </div>
          {jobRows.length === 0 && availableSizes.length > 0 && (
            <div className="mb-2 bg-blue-50 border border-blue-300 rounded p-2 text-xs text-blue-800">
              ℹ️ Tidak ada data pada size <b>{size}</b>. Artikel ini punya data di size: <b>{availableSizes.join(", ")}</b>. Ganti selector size di atas untuk melihatnya.
            </div>
          )}
          {selRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-300 rounded p-2 mb-2 text-sm">
              <b className="text-amber-700">{selRows.length} terpilih →</b>
              <select className={inp + " w-32"} value={bulkPic} onChange={(e) => setBulkPic(e.target.value)}><option value="">Set PIC…</option>{pics.map((p) => <option key={p.id}>{p.name}</option>)}</select>
              <button disabled={!bulkPic} onClick={() => applyBulk({ pic: bulkPic })} className="bg-amber-500 disabled:opacity-40 rounded px-2 py-1 text-xs font-semibold">Terapkan</button>
              <select className={inp + " w-44"} value={bulkWc} onChange={(e) => setBulkWc(e.target.value)}><option value="">Set WC…</option>{wcs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
              <button disabled={!bulkWc} onClick={() => applyBulk({ wcId: bulkWc, allowanceType: "WC", allowance: (wcs.find((w) => w.id === bulkWc) || {}).allowance ?? 0 })} className="bg-amber-500 disabled:opacity-40 rounded px-2 py-1 text-xs font-semibold">Terapkan</button>
              <button onClick={bulkAllowWc} className="bg-purple-500 text-white rounded px-2 py-1 text-xs font-semibold">Allowance = WC</button>
              <button onClick={bulkDelete} className="bg-red-600 text-white rounded px-2 py-1 text-xs font-semibold">Hapus</button>
              <button onClick={() => setSel({})} className="border rounded px-2 py-1 text-xs">Batal</button>
            </div>
          )}
          <div className="overflow-auto max-h-[45vh] border rounded">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0">
                <tr>
                  <th className="px-2 py-2"><input type="checkbox" checked={view.length > 0 && view.every((r) => sel[r.id])} onChange={toggleAll} /></th>
                  {["Elemen", "Tag·Kode Komponen", "WC", "Size", "PIC", "OT", "SMV", "JW", "Sumber", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {view.map((r) => (
                  <tr key={r.id} className={`border-t hover:bg-amber-50 cursor-pointer ${sel[r.id] ? "bg-amber-100" : ""}`} onClick={() => fillFrom(r)}>
                    <td className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={!!sel[r.id]} onChange={() => toggle(r)} /></td>
                    <td className="px-3 py-1.5 font-semibold">{r.element}</td>
                    <td className="px-3 py-1.5">
                      {mapOf[r.element] ? (
                        <span className="font-mono text-xs text-slate-600"><span className="bg-slate-200 rounded px-1 mr-1 font-bold text-slate-700">{tagOf(mapOf[r.element])}</span>L{levelOf(mapOf[r.element])} · {mapOf[r.element]}</span>
                      ) : <span className="text-slate-400 text-xs">— belum di-map —</span>}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">{r.wcId ? wcName(r.wcId) : <span className="text-red-500 text-xs">belum</span>}</td>
                    <td className="px-3 py-1.5">{r.size === "SEMUA" ? <span className="bg-purple-100 text-purple-700 px-2 py-0.5 rounded text-xs font-semibold">SEMUA</span> : r.size}</td>
                    <td className="px-3 py-1.5">{r.pic}</td>
                    <td className="px-3 py-1.5">{r.ot}</td>
                    <td className="px-3 py-1.5 font-semibold text-amber-600">{r.smv}</td>
                    <td className="px-3 py-1.5"><span className={`px-2 py-0.5 rounded text-xs font-bold ${r.jenisWaktu === "K" ? "bg-blue-100 text-blue-700" : "bg-green-100 text-green-700"}`}>{r.jenisWaktu || "P"}</span></td>
                    <td className="px-3 py-1.5"><span className={`px-2 py-0.5 rounded text-xs font-semibold ${badge(r.source)}`}>{r.source}</span></td>
                    <td className="px-3 py-1.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button className="text-purple-600 mr-2" onClick={() => openHistory(r)}>Riwayat</button>
                      <button className="text-blue-600 mr-2" onClick={() => fillFrom(r)}>Edit</button>
                      <button className="text-red-600" onClick={async () => { if (window.confirm("Hapus?")) { await removeDoc("smv", r.id); reload(); onGlobalChanged(); } }}>Hapus</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2 mt-3 text-sm">
            <button disabled={cur === 0} onClick={() => setPage(cur - 1)} className="border rounded px-3 py-1 disabled:opacity-40">←</button>
            <span>Hal {cur + 1} / {pages} ({jobRows.length} elemen)</span>
            <button disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} className="border rounded px-3 py-1 disabled:opacity-40">→</button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl p-8 text-center text-slate-500 text-sm">Pilih artikel di form input untuk melihat tabel elemen.</div>
      )}

      {showHistory && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={() => setShowHistory(false)}>
          <div className="bg-white rounded-xl p-6 w-[600px] max-h-[80vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-4">Riwayat Revisi: {historyTitle}</h3>
            {historyData.length === 0 ? <p className="text-slate-500">Belum ada riwayat revisi.</p> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-100"><tr><th className="p-2 text-left">Tanggal</th><th className="p-2 text-left">Oleh</th><th className="p-2 text-right">SMV Lama</th></tr></thead>
                <tbody>
                  {historyData.map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className="p-2">{new Date(h.archivedAt).toLocaleString("id-ID")}</td>
                      <td className="p-2">{h.archivedBy}</td>
                      <td className="p-2 text-right font-mono">{h.smv}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <button onClick={() => setShowHistory(false)} className="mt-4 w-full bg-slate-200 rounded py-2">Tutup</button>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailProsesTab({ kat, setKat, jenis, setJenis, brand, setBrand, artikel, setArtikel, size, setSize, jenisOpts, brandOpts, articles, jobRows, totalSMV, wcs, sizes, baseSize }) {
  const wcName = (id) => (wcs.find((w) => w.id === id) || {}).name || "—";
  return (
    <div>
      <div className="bg-white rounded-xl p-4 mb-4 grid grid-cols-2 md:grid-cols-5 gap-2">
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
        <select className={inp} value={size} onChange={(e) => setSize(e.target.value)}>
          {sizes.length === 0 && <option value={size}>{size} (belum ada Size Master untuk jenis ini)</option>}
          {sizes.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      {artikel ? (
        <div className="bg-white rounded-xl p-4">
          <h3 className="font-bold text-slate-700 mb-1"> Detail Proses — {artikel} (@ {size})</h3>
          <p className="text-sm text-slate-500 mb-3">{jobRows.length} elemen · Total SMV: <b className="text-amber-600">{totalSMV} menit</b></p>
          <ol className="space-y-1">
            {jobRows.map((r, i) => (
              <li key={r.id} className="flex items-center gap-3 text-sm border-b border-slate-100 py-1.5">
                <span className="w-6 text-right text-slate-400">{i + 1}.</span>
                <span className="flex-1 font-semibold text-slate-700">{r.element}</span>
                <span className={`px-2 py-0.5 rounded text-xs font-bold ${r.jenisWaktu === "K" ? "bg-blue-100 text-blue-700" : "bg-green-100 text-green-700"}`}>{r.jenisWaktu || "P"}</span>
                <span className="text-xs text-slate-500 w-48 truncate">{r.wcId ? wcName(r.wcId) : "—"}</span>
                <span className="w-20 text-right font-semibold text-amber-600">{r.smv} mnt</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="bg-white rounded-xl p-8 text-center text-slate-500 text-sm">Pilih artikel di selector atas untuk melihat detail proses.</div>
      )}
    </div>
  );
}