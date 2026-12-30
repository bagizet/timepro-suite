import { useEffect, useMemo, useState } from "react";
import { getAll, saveDoc, removeDoc, patchDoc, batchUpsert } from "../services/db";
import { usePageState } from "../context/PageStateContext";
import { useAuth } from "../context/AuthContext";
import PageHeader from "../components/PageHeader";
import * as XLSX from "xlsx";

const inp = "w-full border border-slate-300 rounded px-2 py-1.5 text-sm";
const slug = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const linesOf = (t) => (t || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "");
const toUpper = (val) => (val || "").toString().toUpperCase();
const normSize = (s) => (s || "").toString().trim().toLowerCase().replace(/\s*x\s*/gi, " x ");

const HIERARCHY = {
  Mattress: ["Spring Mattress", "Foam Mattress", "Rebounded Mattress", "Topper", "Travel Bed"],
  Multibed: ["Headboard", "Divan", "Single Bed", "MB", "3in1", "2in1"],
  Accessories: ["Sofa", "Mattress Protector", "Bed Linen", "Display Kit", "Baby Product", "Pillow", "Bolster"]
};

// FIX: normalizeKat dengan trim agar lookup HIERARCHY akurat
const normalizeKat = (k) => {
  if (!k) return "";
  const clean = String(k).trim();
  const lower = clean.toLowerCase();
  if (lower === "mattress") return "Mattress";
  if (lower === "multibed") return "Multibed";
  if (lower === "accessories") return "Accessories";
  return clean;
};

const DEFAULT_PIC_MAP = {
  "LADY AMERICANA": "FAZIL", "ELITE": "FAZIL", "IKEA": "FAZIL",
  "MB": "FAZIL", "3IN1": "FAZIL", "2IN1": "FAZIL",
  "TOPPER": "FAZIL", "TRAVEL BED": "FAZIL", "SOFA": "FAZIL",
  "BED LINEN": "FAZIL", "PILLOW": "FAZIL", "BOLSTER": "FAZIL",
  "SERENITY": "ADEL", "CLASSIC": "ADEL", "TOTE": "ADEL",
  "ROYAL": "ADEL", "DIVAN": "ADEL", "SINGLE BED": "ADEL",
  "MATTRESS PROTECTOR": "ADEL", "BABY PRODUCT": "ADEL", "MORO": "ADEL"
};

const empty = {
  kategori: "Mattress", jenisProduk: "Spring Mattress", brand: "", namaArtikel: "",
  globalCode: "", tampilan: "", lineProduksi: "", status: "ACTIVE", pic: "",
};

const docIdOf = (f) => `${(f.globalCode || "").trim()}__${(f.namaArtikel || "").trim().toUpperCase()}`.replace(/[^A-Z0-9]+/g, "_");

const WC_SEED = [
  ["Persiapan Kain", "11001QT", "quilting & single needle", 10, 2],
  ["Persiapan Kain", "11001QT", "embroidery", 10, 1],
  ["Persiapan Kain", "11001QT", "Panel & Cover sewing", 10, 1],
  ["Persiapan Per", "11001PR", "coiler bonnel", 15, 2],
  ["Persiapan Per", "11001PR", "assembler & tembak per bonnel", 15, 2],
  ["Persiapan Per", "11001PR", "coiler & assembler tembak pocket", 15, 2],
  ["Assembly Spring", "11001MT", "persiapan layer, lem dan tembak", 15, 3],
  ["Assembly Spring", "11001MT", "Stitch manual", 10, 2],
  ["Assembly Spring", "11001MT", "tape edge & jahit", 15, 2],
  ["Assembly Spring", "11001MT", "packing & roll pack", 12, 2],
  ["Assembly Foam", "11002KB", "Sarung (KB)", 10, 1],
  ["Assembly Foam", "11002KB", "tape edge", 15, 2],
  ["Assembly Foam", "11002KB", "packing & roll pack", 12, 2],
  ["Persiapan Kayu", "11001WP", "persiapan komponen", 12, 1],
  ["Persiapan Kayu", "11001WP", "rakit rangka kayu", 15, 2],
  ["Assembly Multibed", "11001DH", "tembak rangka per", 15, 2],
  ["Assembly Multibed", "11001DH", "meja rakit & packing", 12, 2],
  ["Accessories", "11001BA", "quilting", 10, 1],
  ["Accessories", "11001BA", "cutting & jahit, steam", 10, 1],
  ["Accessories", "11001BA", "filling (khusus bantal guling)", 12, 1],
  ["Accessories", "11001BA", "steam, packing & rollpack", 12, 1],
];

const wcIdOf = (w) => slug(`${w.branchPlant}|${w.name}`);
const lineIdOf = (bp, name) => slug(`${bp}|${name}`);
const picIdOf = (jenis, brand) => slug(`${jenis}|${brand}`);

export default function MasterData() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const canEditSizes = isAdmin || user?.role === "ie";
  const [tab, setTab] = usePageState("md.tab", "articles");
  const effective = tab === "pics" && !isAdmin ? "articles" : tab;
  
  const tabs = [
    { id: "articles", label: "Articles", active: effective === "articles", onClick: () => setTab("articles") },
    ...(isAdmin ? [{ id: "pics", label: "PIC Management", active: effective === "pics", onClick: () => setTab("pics") }] : []),
    { id: "wcs", label: "Work Centers", active: effective === "wcs", onClick: () => setTab("wcs") },
    { id: "lines", label: "Line Production", active: effective === "lines", onClick: () => setTab("lines") },
    ...(canEditSizes ? [{ id: "sizes", label: "Size Master", active: effective === "sizes", onClick: () => setTab("sizes") }] : []),
  ];

  return (
    <div>
      <PageHeader icon="🗂️" title="Master Data" tabs={tabs} />
      {effective === "articles" ? <ArticlesTab /> : effective === "pics" ? <PicsTab /> : effective === "sizes" ? <SizeMasterTab /> : effective === "lines" ? <LinesTab /> : <WcTab />}
    </div>
  );
}

// ====== TAB ARTICLES ======
function ArticlesTab() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = usePageState("md.q", "");
  const [fKat, setFKat] = usePageState("md.fkat", "");
  const [fJenis, setFJenis] = usePageState("md.fjenis", "");
  const [fBrand, setFBrand] = usePageState("md.fbrand", "");
  const [fStatus, setFStatus] = usePageState("md.fstatus", "");
  const [page, setPage] = useState(0);
  const [form, setForm] = useState(null);
  const [showPaste, setShowPaste] = useState(false);
  const [picAssignments, setPicAssignments] = useState([]);
  const [pGlobal, setPGlobal] = useState("");
  const [pNama, setPNama] = useState("");
  const [pBrand, setPBrand] = useState("");
  const [pKat, setPKat] = useState("");
  const [pJenis, setPJenis] = useState("");
  const [pPic, setPPic] = useState("");

  const load = () => {
    getAll("articles").then(setRows);
    getAll("picAssignments").then(setPicAssignments).catch(() => setPicAssignments([]));
  };
  useEffect(() => { load(); }, []);

  const allBrands = useMemo(() => [...new Set(rows.map((r) => r.brand).filter(Boolean))].sort(), [rows]);
  const allJenis = useMemo(() => fKat ? (HIERARCHY[normalizeKat(fKat)] || []) : [], [fKat]);
  const kats = Object.keys(HIERARCHY);

  const getPicFor = (brand, jenisProduk) => {
    const b = (brand || "").toUpperCase();
    const j = (jenisProduk || "").toUpperCase();
    const exact = picAssignments.find((p) => p.jenisProduk?.toUpperCase() === j && p.brand?.toUpperCase() === b && p.active !== false);
    if (exact) return exact.pic;
    const jenisOnly = picAssignments.find((p) => p.jenisProduk?.toUpperCase() === j && (!p.brand || p.brand === "") && p.active !== false);
    if (jenisOnly) return jenisOnly.pic;
    const brandOnly = picAssignments.find((p) => p.brand?.toUpperCase() === b && (!p.jenisProduk || p.jenisProduk === "") && p.active !== false);
    if (brandOnly) return brandOnly.pic;
    return DEFAULT_PIC_MAP[b] || DEFAULT_PIC_MAP[j] || "";
  };

  const filtered = useMemo(() => rows.filter((r) =>
    (!q || `${r.namaArtikel} ${r.globalCode}`.toLowerCase().includes(q.toLowerCase())) &&
    (!fKat || normalizeKat(r.kategori) === normalizeKat(fKat)) &&
    (!fJenis || r.jenisProduk === fJenis) &&
    (!fBrand || r.brand === fBrand) &&
    (!fStatus || r.status === fStatus)
  ), [rows, q, fKat, fJenis, fBrand, fStatus]);

  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const view = filtered.slice(page * 50, page * 50 + 50);

  const del = async (r) => {
    if (window.confirm(`Hapus ${r.namaArtikel}?`)) { await removeDoc("articles", r.id); load(); }
  };

  const handleFormChange = (field, value) => {
    const newForm = { ...form, [field]: ["kategori", "jenisProduk"].includes(field) ? value : toUpper(value) };
    if (field === "kategori") {
      newForm.jenisProduk = "";
      newForm.brand = "";
      newForm.pic = "";
    } else if (field === "jenisProduk") {
      newForm.brand = "";
      newForm.pic = "";
    } else if (field === "brand") {
      newForm.pic = getPicFor(value, newForm.jenisProduk);
    }
    setForm(newForm);
  };

  const normalizeAllCase = async () => {
    if (!window.confirm("Ubah SEMUA field teks menjadi HURUF BESAR?")) return;
    const docs = rows.map((r) => {
      const n = { ...r, docId: r.id };
      Object.keys(n).forEach((k) => {
        if (typeof n[k] === "string" && k !== "id" && k !== "docId") {
          n[k] = n[k].toUpperCase();
        }
      });
      return n;
    });
    await batchUpsert("articles", docs, "docId");
    load();
    alert(`✅ ${docs.length} artikel dirapikan.`);
  };

  const downloadArticles = () => {
    if (!filtered.length) return alert("Tidak ada data.");
    const aoa = [
      ["kategori", "jenis_produk", "brand", "artikel", "global_code", "tampilan", "line_produksi", "status", "pic"],
      ...filtered.map((r) => [r.kategori, r.jenisProduk, r.brand, r.namaArtikel, r.globalCode, r.tampilan || "", r.lineProduksi || "", r.status, r.pic]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Articles");
    XLSX.writeFile(wb, `articles_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const onPasteCommit = async () => {
    const globals = linesOf(pGlobal);
    const names = linesOf(pNama).map((s) => s.toUpperCase());
    if (!globals.length || !names.length) return alert("Isi Global Code & Nama Artikel!");
    const zip = (arr, len) => arr.length === len ? arr : arr.length === 1 ? Array(len).fill(arr[0]) : Array(len).fill("");
    const len = globals.length;
    const bad = [["Nama Artikel", pNama, [len]], ["Kategori", pKat, [1, len]], ["Jenis Produk", pJenis, [1, len]], ["Brand", pBrand, [1, len]], ["PIC", pPic, [0, 1, len]]]
      .filter(([, text, ok]) => !ok.includes(linesOf(text).length)).map(([label, text]) => `${label}: ${linesOf(text).length} baris`);
    if (bad.length) return alert(`Jumlah baris tidak cocok dengan Global Code (${len} baris):\n${bad.join("\n")}`);
    const docs = globals.map((g, i) => {
      const brand = zip(linesOf(pBrand).map(s => s.toUpperCase()), len)[i] || "";
      const jenis = zip(linesOf(pJenis), len)[i] || "";
      return {
        docId: docIdOf({ globalCode: g, namaArtikel: names[i] }),
        kategori: zip(linesOf(pKat), len)[i],
        jenisProduk: jenis,
        brand, namaArtikel: names[i], globalCode: g,
        status: "ACTIVE",
        pic: zip(linesOf(pPic), len)[i] || getPicFor(brand, jenis),
      };
    });
    await batchUpsert("articles", docs, "docId");
    load();
    alert(`✅ ${docs.length} artikel tersimpan.`);
  };

  return (
    <div className="bg-white rounded-xl p-4">
      <div className="flex flex-wrap gap-2 mb-3">
        <input className={inp + " max-w-xs"} placeholder="Cari..." value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        <select className={inp + " w-40"} value={fKat} onChange={(e) => { setFKat(e.target.value); setFJenis(""); setPage(0); }}>
          <option value="">Semua Kategori</option>
          {kats.map((k) => <option key={k}>{k}</option>)}
        </select>
        <select className={inp + " w-40"} value={fJenis} onChange={(e) => { setFJenis(e.target.value); setPage(0); }}>
          <option value="">Semua Jenis</option>
          {allJenis.map((j) => <option key={j}>{j}</option>)}
        </select>
        <select className={inp + " w-40"} value={fBrand} onChange={(e) => { setFBrand(e.target.value); setPage(0); }}>
          <option value="">Semua Brand</option>
          {allBrands.map((b) => <option key={b}>{b}</option>)}
        </select>
        <select className={inp + " w-36"} value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
          <option value="">Semua Status</option>
          <option>ACTIVE</option>
          <option>INACTIVE</option>
        </select>
        <button onClick={() => setShowPaste(!showPaste)} className="bg-purple-500 text-white rounded px-3 py-1.5 text-sm">⌨️ Paste</button>
        <button onClick={normalizeAllCase} className="bg-teal-500 text-white rounded px-3 py-1.5 text-sm font-semibold">Rapikan Semua Kapital</button>
        <button onClick={downloadArticles} className="bg-slate-600 text-white rounded px-3 py-1.5 text-sm">Excel</button>
        <button onClick={() => setForm({ ...empty })} className="ml-auto bg-amber-500 text-slate-900 font-semibold rounded px-4 py-1.5 text-sm">+ Tambah</button>
      </div>

      {showPaste && (
        <div className="bg-purple-50 border border-purple-200 rounded p-4 mb-3">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <label className="text-xs font-semibold">Global Code *<textarea rows={3} className={inp} value={pGlobal} onChange={(e) => setPGlobal(e.target.value)} /></label>
            <label className="text-xs font-semibold">Nama Artikel *<textarea rows={3} className={inp} value={pNama} onChange={(e) => setPNama(e.target.value)} /></label>
            <label className="text-xs font-semibold">Brand<textarea rows={3} className={inp} value={pBrand} onChange={(e) => setPBrand(e.target.value)} /></label>
            <label className="text-xs font-semibold">Kategori<textarea rows={2} className={inp} value={pKat} onChange={(e) => setPKat(e.target.value)} /></label>
            <label className="text-xs font-semibold">Jenis Produk<textarea rows={2} className={inp} value={pJenis} onChange={(e) => setPJenis(e.target.value)} /></label>
            <label className="text-xs font-semibold">PIC (kosongkan = auto)<textarea rows={2} className={inp} value={pPic} onChange={(e) => setPPic(e.target.value)} /></label>
          </div>
          <button onClick={onPasteCommit} className="mt-2 bg-purple-600 text-white font-bold rounded px-4 py-1">Proses</button>
        </div>
      )}

      <div className="overflow-auto max-h-[60vh] border rounded">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 sticky top-0">
            <tr>{["Artikel", "Global Code", "Kategori", "Jenis", "Brand", "PIC", "Status", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {view.map((r) => (
              <tr key={r.id} className="border-t hover:bg-amber-50">
                <td className="px-3 py-1.5">{r.namaArtikel}</td>
                <td className="px-3 py-1.5 text-slate-500 font-mono text-xs">{r.globalCode}</td>
                <td className="px-3 py-1.5">{r.kategori}</td>
                <td className="px-3 py-1.5 text-xs">{r.jenisProduk}</td>
                <td className="px-3 py-1.5">{r.brand}</td>
                <td className="px-3 py-1.5 font-semibold">{r.pic}</td>
                <td className="px-3 py-1.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${r.status === "ACTIVE" ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-500"}`}>{r.status}</span>
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">
                  <button className="text-blue-600 mr-2" onClick={() => setForm({ ...empty, ...r })}>Edit</button>
                  <button className="text-red-600" onClick={() => del(r)}>Hapus</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 mt-3 text-sm">
        <button disabled={page === 0} onClick={() => setPage(page - 1)} className="border rounded px-3 py-1 disabled:opacity-40">←</button>
        <span>Hal {page + 1} / {pages}</span>
        <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="border rounded px-3 py-1 disabled:opacity-40">→</button>
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[520px] max-h-[90vh] overflow-auto">
            <h3 className="font-bold mb-4">{form.globalCode ? "Edit Artikel" : "Tambah Artikel"}</h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-600">Kategori
                <select className={inp} value={form.kategori} onChange={(e) => handleFormChange("kategori", e.target.value)}>
                  {kats.map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Jenis Produk
                <select className={inp} value={form.jenisProduk} onChange={(e) => handleFormChange("jenisProduk", e.target.value)}>
                  <option value="">— Pilih Jenis —</option>
                  {(HIERARCHY[normalizeKat(form.kategori)] || []).map((j) => <option key={j}>{j}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Brand
                <select className={inp} value={form.brand} onChange={(e) => handleFormChange("brand", e.target.value)}>
                  <option value="">— Pilih Brand —</option>
                  {allBrands.map((b) => <option key={b}>{b}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">PIC (auto-suggest, bisa edit)
                <input className={inp} value={form.pic} onChange={(e) => setForm({ ...form, pic: toUpper(e.target.value) })} placeholder="FAZIL / ADEL" />
              </label>
              <label className="text-xs font-semibold text-slate-600 col-span-2">Nama Artikel
                <input className={inp} value={form.namaArtikel} onChange={(e) => setForm({ ...form, namaArtikel: toUpper(e.target.value) })} />
              </label>
              <label className="text-xs font-semibold text-slate-600 col-span-2">Global Code
                <input className={inp} value={form.globalCode} onChange={(e) => setForm({ ...form, globalCode: toUpper(e.target.value) })} />
              </label>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setForm(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={async () => {
                if (!form.namaArtikel || !form.globalCode) return alert("Nama & Global Code wajib!");
                const { id, ...body } = form;
                await saveDoc("articles", id || docIdOf(form), body);
                setForm(null); load();
              }}>Simpan</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ====== TAB PIC MANAGEMENT ======
function PicsTab() {
  const [assignments, setAssignments] = useState([]);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");

  const load = () => getAll("picAssignments").then((r) => setAssignments(r.sort((a, b) => (a.kategori || "").localeCompare(b.kategori || "") || (a.jenisProduk || "").localeCompare(b.jenisProduk || "") || (a.brand || "").localeCompare(b.brand || ""))));
  useEffect(() => { load(); }, []);

  const kats = Object.keys(HIERARCHY);
  const allJenis = useMemo(() => form?.kategori ? (HIERARCHY[normalizeKat(form.kategori)] || []) : [], [form?.kategori]);
  const allBrands = useMemo(() => [...new Set(assignments.map((a) => a.brand).filter(Boolean))].sort(), [assignments]);

  const filtered = useMemo(() => {
    if (!q) return assignments;
    return assignments.filter((a) => `${a.kategori} ${a.jenisProduk} ${a.brand} ${a.pic}`.toLowerCase().includes(q.toLowerCase()));
  }, [assignments, q]);

  const saveForm = async () => {
    if (!form.jenisProduk && !form.brand) return alert("Isi minimal Jenis Produk ATAU Brand!");
    if (!form.pic) return alert("PIC wajib!");
    const id = picIdOf(form.jenisProduk || "", form.brand || "");
    await saveDoc("picAssignments", id, {
      ...form,
      kategori: form.kategori || "",
      jenisProduk: form.jenisProduk || "",
      brand: form.brand || "",
      pic: toUpper(form.pic),
      active: true,
      updatedAt: new Date().toISOString(),
    });
    setForm(null);
    load();
    alert("Assignment PIC tersimpan!");
  };

  const del = async (a) => {
    if (!window.confirm(`Hapus assignment ${a.jenisProduk || "*"} + ${a.brand || "*"} → ${a.pic}?`)) return;
    await removeDoc("picAssignments", a.id);
    load();
  };

  const toggleActive = async (a) => {
    await patchDoc("picAssignments", a.id, { active: !a.active });
    load();
  };

  return (
    <div className="bg-white rounded-xl p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div>
          <h3 className="font-bold text-slate-700">PIC Management (Per Kategori + Jenis Produk + Brand)</h3>
          <p className="text-xs text-slate-500">Atur PIC default untuk kombinasi. Kosongkan salah satu = wildcard.</p>
        </div>
        <button onClick={() => setForm({ kategori: "", jenisProduk: "", brand: "", pic: "" })} className="bg-amber-500 hover:bg-amber-600 text-slate-900 rounded px-4 py-1.5 text-sm font-semibold">+ Tambah Assignment</button>
      </div>

      <input className={inp + " max-w-xs mb-3"} placeholder="Cari assignment..." value={q} onChange={(e) => setQ(e.target.value)} />
      
      <div className="bg-blue-50 border border-blue-200 rounded p-3 mb-4 text-xs">
        <b>Default PIC (hardcode):</b> Jika tidak ada assignment user, sistem pakai default dari gambar kerja.
        <div className="mt-1 text-slate-600">
          <b>FAZIL:</b> Lady Americana, Elite, IKEA, MB, 3in1, 2in1, Topper, Travel Bed, Sofa, Bed Linen, Pillow, Bolster<br />
          <b>ADEL:</b> Serenity, Classic, Tote, Royal, Divan, Single Bed, Mattress Protector, Baby Product, Moro
        </div>
      </div>

      <div className="overflow-auto max-h-[60vh] border rounded">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 sticky top-0">
            <tr>{["Kategori", "Jenis Produk", "Brand", "PIC", "Status", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map((a) => (
              <tr key={a.id} className="border-t hover:bg-amber-50">
                <td className="px-3 py-1.5">{a.kategori || <span className="text-slate-400 italic">* SEMUA</span>}</td>
                <td className="px-3 py-1.5 font-semibold">{a.jenisProduk || <span className="text-slate-400 italic">* SEMUA</span>}</td>
                <td className="px-3 py-1.5">{a.brand || <span className="text-slate-400 italic">* SEMUA</span>}</td>
                <td className="px-3 py-1.5 font-bold text-amber-700">{a.pic}</td>
                <td className="px-3 py-1.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${a.active ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-500"}`}>{a.active ? "AKTIF" : "NONAKTIF"}</span>
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">
                  <button className="text-blue-600 mr-2" onClick={() => setForm({ ...a })}>Edit</button>
                  <button className="text-amber-600 mr-2" onClick={() => toggleActive(a)}>{a.active ? "Nonaktifkan" : "Aktifkan"}</button>
                  <button className="text-red-600" onClick={() => del(a)}>Hapus</button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={6} className="text-center text-slate-500 py-6">Belum ada assignment PIC.</td></tr>}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[500px]">
            <h3 className="font-bold text-lg mb-4">{form.id ? "Edit Assignment PIC" : "Tambah Assignment PIC"}</h3>
            <div className="space-y-3">
              <label className="text-xs font-semibold text-slate-600 block">Kategori (kosongkan = SEMUA kategori)
                <select className={inp} value={form.kategori || ""} onChange={(e) => setForm({ ...form, kategori: e.target.value, jenisProduk: "" })}>
                  <option value="">* SEMUA KATEGORI</option>
                  {kats.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600 block">Jenis Produk (kosongkan = SEMUA jenis)
                <select className={inp} value={form.jenisProduk || ""} onChange={(e) => setForm({ ...form, jenisProduk: e.target.value })} disabled={!form.kategori}>
                  <option value="">* SEMUA JENIS PRODUK</option>
                  {allJenis.map((j) => <option key={j} value={j}>{j}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600 block">Brand (kosongkan = SEMUA brand)
                <select className={inp} value={form.brand || ""} onChange={(e) => setForm({ ...form, brand: e.target.value })}>
                  <option value="">* SEMUA BRAND</option>
                  {allBrands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600 block">Brand (manual, jika tidak ada di list)
                <input className={inp} value={form._brandManual || ""} onChange={(e) => setForm({ ...form, _brandManual: e.target.value, brand: e.target.value })} placeholder="Ketik brand baru..." />
              </label>
              <label className="text-xs font-semibold text-slate-600 block">PIC
                <input className={inp} value={form.pic || ""} onChange={(e) => setForm({ ...form, pic: toUpper(e.target.value) })} placeholder="FAZIL / ADEL" />
              </label>
              <div className="bg-amber-50 border border-amber-200 rounded p-2 text-xs">
                <b>Preview:</b> {form.kategori || "* SEMUA KATEGORI"} + {form.jenisProduk || "* SEMUA JENIS"} + {form.brand || "* SEMUA BRAND"} → <b className="text-amber-700">{form.pic || "—"}</b>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setForm(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={saveForm}>Simpan</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ====== TAB SIZE MASTER ======
function SizeMasterTab() {
  const [profiles, setProfiles] = useState([]);
  const [selectedKat, setSelectedKat] = useState("");
  const [selectedJenis, setSelectedJenis] = useState("");
  const [newBase, setNewBase] = useState("");
  const [newSizes, setNewSizes] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editBase, setEditBase] = useState("");
  const [editSizes, setEditSizes] = useState("");

  const load = async () => { try { setProfiles(await getAll("sizeMasters")); } catch (e) { alert(e.message); } };
  useEffect(() => { load(); }, []);

  const tryWrite = async (fn) => { try { await fn(); await load(); return true; } catch (e) { alert(e.message); return false; } };
  const availableJenis = selectedKat ? (HIERARCHY[normalizeKat(selectedKat)] || []) : [];

  const addProfile = async () => {
    if (!selectedKat || !selectedJenis || !newBase) return alert("Kategori, Jenis, & Base Size wajib!");
    const id = `${selectedKat}__${selectedJenis}`;
    if (profiles.find((p) => p.id === id)) return alert(`Profil untuk ${selectedJenis} sudah ada!`);
    const sizes = linesOf(newSizes).length ? linesOf(newSizes) : [newBase];
    if (!sizes.includes(newBase)) sizes.unshift(newBase);
    await tryWrite(() => saveDoc("sizeMasters", id, {
      id, kategori: selectedKat, jenisProduk: selectedJenis, baseSize: toUpper(newBase), sizes: sizes.map(toUpper).sort(), updatedAt: new Date().toISOString(),
    }));
    setSelectedJenis(""); setNewBase(""); setNewSizes("");
  };

  const startEdit = (p) => { setEditingId(p.id); setEditBase(p.baseSize); setEditSizes(p.sizes.join("\n")); };
  
  const saveEdit = async () => {
    if (!editingId || !editBase) return alert("Base Size wajib!");
    const p = profiles.find(x => x.id === editingId);
    const sizes = linesOf(editSizes).length ? linesOf(editSizes) : [editBase];
    if (!sizes.includes(editBase)) sizes.unshift(editBase);
    await tryWrite(() => saveDoc("sizeMasters", editingId, { ...p, baseSize: toUpper(editBase), sizes: sizes.map(toUpper).sort() }));
    setEditingId(null);
  };

  const deleteProfile = async (id) => { if (window.confirm("Hapus?")) await tryWrite(() => removeDoc("sizeMasters", id)); };

  return (
    <div className="bg-white rounded-xl p-4">
      <h3 className="font-bold text-slate-700 mb-1">Size Master (Per Jenis Produk)</h3>
      <p className="text-xs text-slate-500 mb-4">Definisikan ukuran spesifik untuk setiap Jenis Produk.</p>
      
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-6 p-3 bg-slate-50 rounded border border-slate-200">
        <label className="text-xs font-semibold text-slate-600">Kategori
          <select className={inp} value={selectedKat} onChange={(e) => { setSelectedKat(e.target.value); setSelectedJenis(""); }}>
            <option value="">— Pilih —</option>
            {Object.keys(HIERARCHY).map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Jenis Produk
          <select className={inp} value={selectedJenis} onChange={(e) => setSelectedJenis(e.target.value)} disabled={!selectedKat}>
            <option value="">— Pilih —</option>
            {availableJenis.map((j) => <option key={j}>{j}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Base Size
          <input className={inp} value={newBase} onChange={(e) => setNewBase(toUpper(e.target.value))} placeholder="200 X 160" />
        </label>
        <div className="flex items-end">
          <button onClick={addProfile} className="bg-amber-500 hover:bg-amber-600 rounded px-3 py-1.5 text-sm font-semibold w-full">+ Tambah Profil</button>
        </div>
        <label className="text-xs font-semibold text-slate-600 md:col-span-4">Variasi Ukuran (1 per baris)
          <textarea className={inp} rows={2} value={newSizes} onChange={(e) => setNewSizes(toUpper(e.target.value))} placeholder={"200 X 180\n200 X 200"} />
        </label>
      </div>

      <div className="space-y-3">
        {Object.keys(HIERARCHY).map((kat) => {
          const katProfiles = profiles.filter(p => normalizeKat(p.kategori) === kat);
          if (katProfiles.length === 0) return null;
          return (
            <div key={kat} className="border rounded-lg p-3 bg-slate-50">
              <h4 className="font-bold text-slate-700 mb-2">{kat}</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {katProfiles.map((p) => (
                  <div key={p.id} className="bg-white p-3 rounded border border-slate-200">
                    {editingId === p.id ? (
                      <div className="space-y-2">
                        <div className="font-semibold text-amber-600">{p.jenisProduk} (Edit)</div>
                        <input className={inp} value={editBase} onChange={(e) => setEditBase(toUpper(e.target.value))} placeholder="Base Size" />
                        <textarea className={inp} rows={3} value={editSizes} onChange={(e) => setEditSizes(toUpper(e.target.value))} />
                        <div className="flex gap-2">
                          <button onClick={saveEdit} className="bg-green-500 text-white rounded px-3 py-1 text-xs">Simpan</button>
                          <button onClick={() => setEditingId(null)} className="border rounded px-3 py-1 text-xs">Batal</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-semibold text-slate-800">{p.jenisProduk}</span>
                          <div className="flex gap-2">
                            <button onClick={() => startEdit(p)} className="text-blue-600 text-xs">Edit</button>
                            <button onClick={() => deleteProfile(p.id)} className="text-red-600 text-xs">Hapus</button>
                          </div>
                        </div>
                        <div className="text-xs text-slate-500 mb-2">Base: <b>{p.baseSize}</b> ({p.sizes.length} ukuran)</div>
                        <div className="flex flex-wrap gap-1">
                          {p.sizes.map((s) => (
                            <span key={s} className={`px-2 py-0.5 rounded text-xs border ${s === p.baseSize ? "bg-amber-100 border-amber-300 font-bold" : "bg-white border-slate-200"}`}>
                              {s} {s === p.baseSize && "★"}
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {profiles.length === 0 && <p className="text-center text-slate-500 py-6">Belum ada profil ukuran.</p>}
      </div>
    </div>
  );
}

// ====== TAB LINE PRODUCTION ======
function LinesTab() {
  const [lines, setLines] = useState([]);
  const [wcs, setWcs] = useState([]);
  const [articles, setArticles] = useState([]);
  const [sizeMasters, setSizeMasters] = useState([]);
  const [smvData, setSmvData] = useState([]);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");

  const load = async () => {
    setLines((await getAll("lines")).sort((a, b) => (a.branchPlant || "").localeCompare(b.branchPlant || "") || (a.name || "").localeCompare(b.name || "")));
    setWcs(await getAll("workcenters"));
    setArticles(await getAll("articles"));
    setSizeMasters(await getAll("sizeMasters"));
    setSmvData(await getAll("smv"));
  };
  useEffect(() => { load(); }, []);

  const branchPlants = useMemo(() => {
    const set = new Set(wcs.map((w) => (w.branchPlant || "").trim()).filter(Boolean));
    lines.forEach((l) => { if (l.branchPlant) set.add(l.branchPlant.trim()); });
    return [...set].sort();
  }, [wcs, lines]);

  const categories = useMemo(() => Object.keys(HIERARCHY), []);

  const availableArticles = useMemo(() => {
    if (!form?.jenisProduk || !form?.category) return [];
    const normJenis = (form.jenisProduk || "").toUpperCase();
    const normKat = normalizeKat(form.category).toUpperCase();
    return articles.filter((a) => {
      const aJenis = (a.jenisProduk || "").toUpperCase();
      const aKat = normalizeKat(a.kategori).toUpperCase();
      return aJenis === normJenis && aKat === normKat;
    });
  }, [form?.jenisProduk, form?.category, articles]);

  const baseSizeOptions = useMemo(() => {
    if (!form?.jenisProduk) return [];
    const normJenis = (form.jenisProduk || "").toUpperCase();
    const matched = sizeMasters.find((s) => (s.jenisProduk || "").toUpperCase() === normJenis);
    return matched?.sizes || [];
  }, [form?.jenisProduk, sizeMasters]);

  const calculatedBaseSmv = useMemo(() => {
    if (!form?.branchPlant || !form?.baseArticle || !form?.baseSize) return 0;
    const bp = (form.branchPlant || "").toUpperCase();
    const artikel = (form.baseArticle || "").toUpperCase();
    const size = form.baseSize;
    const relevantSmv = smvData.filter((x) => {
      const matchArtikel = (x.artikel || "").toUpperCase() === artikel;
      const matchSize = normSize(x.size) === normSize(size) || x.size === "SEMUA";
      return matchArtikel && matchSize;
    });
    const wcMap = new Map(wcs.map((w) => [w.id, w]));
    const smvForBP = relevantSmv.filter((x) => {
      const wc = wcMap.get(x.wcId);
      return wc && (wc.branchPlant || "").toUpperCase() === bp;
    });
    const total = smvForBP.reduce((sum, x) => sum + (x.smv || 0), 0);
    return Math.round(total * 1000) / 1000;
  }, [form?.branchPlant, form?.baseArticle, form?.baseSize, smvData, wcs]);

  // FIX: availableJenis pakai normalizeKat yang sudah di-trim
  const availableJenis = useMemo(() => {
    const normCat = normalizeKat(form?.category);
    return normCat ? (HIERARCHY[normCat] || []) : [];
  }, [form?.category]);

  const filtered = useMemo(() => {
    if (!q) return lines;
    return lines.filter((l) => `${l.name} ${l.branchPlant} ${l.category || ""} ${l.jenisProduk || ""}`.toLowerCase().includes(q.toLowerCase()));
  }, [lines, q]);

  const openAdd = () => setForm({ branchPlant: "", names: [""], category: "", jenisProduk: "", baseArticle: "", baseSize: "" });
  
  const openEdit = (l) => setForm({
    id: l.id, branchPlant: l.branchPlant, names: [l.name],
    category: normalizeKat(l.category), jenisProduk: l.jenisProduk || "",
    baseArticle: l.baseArticle || "", baseSize: l.baseSize || ""
  });

  const addNameField = () => setForm({ ...form, names: [...form.names, ""] });
  const updateName = (idx, val) => { const n = [...form.names]; n[idx] = toUpper(val); setForm({ ...form, names: n }); };
  const removeNameField = (idx) => { if (form.names.length <= 1) return; setForm({ ...form, names: form.names.filter((_, i) => i !== idx) }); };

  const saveForm = async () => {
    const bp = toUpper((form.branchPlant || "").trim());
    const cleanNames = form.names.map((n) => toUpper(n).trim()).filter(Boolean);
    if (!bp) return alert("Branch Plant wajib!");
    if (cleanNames.length === 0) return alert("Isi minimal 1 Nama Line!");
    if (!form.category) return alert("Kategori wajib!");
    if (!form.jenisProduk) return alert("Jenis Produk wajib!");
    if (!form.baseArticle) return alert("Base Product wajib!");
    
    const baseSmv = calculatedBaseSmv;
    const docs = cleanNames.map((name) => ({
      docId: lineIdOf(bp, name),
      branchPlant: bp,
      name,
      category: form.category,
      jenisProduk: form.jenisProduk,
      baseArticle: form.baseArticle,
      baseSize: form.baseSize,
      baseSmv,
      active: true,
      updatedAt: new Date().toISOString(),
    }));
    await batchUpsert("lines", docs, "docId");
    setForm(null);
    load();
    alert(`✅ ${docs.length} line tersimpan.`);
  };

  const toggleActive = async (l) => { await patchDoc("lines", l.id, { active: !l.active }); load(); };
  const del = async (l) => { if (window.confirm(`Hapus ${l.name}?`)) { await removeDoc("lines", l.id); load(); } };
  const handleKeyDown = (e) => { if (e.key === "Enter" && e.target.tagName !== "TEXTAREA") { e.preventDefault(); saveForm(); } };

  return (
    <div className="bg-white rounded-xl p-4">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <div>
          <h3 className="font-bold text-slate-700">Line Production</h3>
          <p className="text-xs text-slate-500">Daftar line produksi per branch plant + jenis produk.</p>
        </div>
        <button onClick={openAdd} className="bg-amber-500 hover:bg-amber-600 text-slate-900 rounded px-4 py-1.5 text-sm font-semibold">+ Tambah Line</button>
      </div>

      <input className={inp + " max-w-xs mb-3"} placeholder="Cari..." value={q} onChange={(e) => setQ(e.target.value)} />
      
      <div className="overflow-auto max-h-[60vh] border rounded">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 sticky top-0">
            <tr>{["Branch Plant", "Nama Line", "Kategori", "Jenis Produk", "Base Product", "Base Size", "Base SMV", "Status", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map((l) => (
              <tr key={l.id} className="border-t hover:bg-amber-50">
                <td className="px-3 py-1.5 font-mono text-xs">{l.branchPlant}</td>
                <td className="px-3 py-1.5 font-semibold">{l.name}</td>
                <td className="px-3 py-1.5">{normalizeKat(l.category) || "—"}</td>
                <td className="px-3 py-1.5 text-xs">{l.jenisProduk || "—"}</td>
                <td className="px-3 py-1.5 text-xs">{l.baseArticle || "—"}</td>
                <td className="px-3 py-1.5 text-xs">{l.baseSize || "—"}</td>
                <td className="px-3 py-1.5 font-mono text-xs">{l.baseSmv || "0"}</td>
                <td className="px-3 py-1.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${l.active ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-500"}`}>{l.active ? "AKTIF" : "NONAKTIF"}</span>
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">
                  <button className="text-blue-600 mr-2" onClick={() => openEdit(l)}>Edit</button>
                  <button className="text-amber-600 mr-2" onClick={() => toggleActive(l)}>{l.active ? "Nonaktifkan" : "Aktifkan"}</button>
                  <button className="text-red-600" onClick={() => del(l)}>Hapus</button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={9} className="text-center text-slate-500 py-6">Belum ada data.</td></tr>}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[600px] max-h-[90vh] overflow-auto" onKeyDown={handleKeyDown}>
            <h3 className="font-bold text-lg mb-4">{form.id ? "Edit Line" : "Tambah Line"}</h3>
            <div className="space-y-4">
              <label className="text-xs font-semibold text-slate-600 block">Branch Plant
                <input className={inp} value={form.branchPlant || ""} onChange={(e) => setForm({ ...form, branchPlant: toUpper(e.target.value) })} list="bp-list" placeholder="Pilih atau ketik..." />
                <datalist id="bp-list">{branchPlants.map((bp) => <option key={bp} value={bp} />)}</datalist>
              </label>
              
              <div className="border-t border-slate-200 pt-3">
                <h4 className="font-semibold text-slate-700 mb-2 text-sm">Konfigurasi Line</h4>
                <div className="grid grid-cols-2 gap-3">
                  {/* FIX: Hapus toUpper, pakai normalizeKat langsung */}
                  <label className="text-xs font-semibold text-slate-600 block">Kategori
                    <select className={inp} value={form.category || ""} onChange={(e) => {
                      const val = e.target.value;
                      setForm({ ...form, category: normalizeKat(val), jenisProduk: "", baseArticle: "", baseSize: "" });
                    }}>
                      <option value="">— Pilih —</option>
                      {categories.map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </label>
                  
                  <label className="text-xs font-semibold text-slate-600 block">Jenis Produk
                    <select className={inp} value={form.jenisProduk || ""} onChange={(e) => {
                      const val = e.target.value;
                      setForm({ ...form, jenisProduk: val, baseArticle: "", baseSize: "" });
                    }} disabled={!form.category}>
                      <option value="">— Pilih —</option>
                      {availableJenis.map((j) => <option key={j} value={j}>{j}</option>)}
                    </select>
                  </label>
                  
                  <label className="text-xs font-semibold text-slate-600 block">Base Product ({availableArticles.length} artikel)
                    <select className={inp} value={form.baseArticle || ""} onChange={(e) => {
                      const val = e.target.value;
                      setForm({ ...form, baseArticle: val, baseSize: "" });
                    }} disabled={!form.jenisProduk}>
                      <option value="">— Pilih —</option>
                      {availableArticles.map((a) => <option key={a.id} value={a.namaArtikel}>{a.namaArtikel}</option>)}
                    </select>
                  </label>
                  
                  <label className="text-xs font-semibold text-slate-600 block">Base Size
                    <select className={inp} value={form.baseSize || ""} onChange={(e) => setForm({ ...form, baseSize: toUpper(e.target.value) })} disabled={!form.jenisProduk}>
                      <option value="">— Pilih —</option>
                      {baseSizeOptions.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </label>
                </div>
                
                {form.branchPlant && form.baseArticle && form.baseSize && (
                  <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded">
                    <div className="text-xs font-semibold text-blue-700 mb-1">Preview Base SMV (per Branch Plant)</div>
                    <div className="text-sm text-slate-700">
                      <b>{form.branchPlant}</b> · {form.baseArticle} @ {form.baseSize} = <b className="text-amber-600 text-lg">{calculatedBaseSmv} menit</b>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      Total SMV dari semua elemen yang Work Center-nya branchPlant = {form.branchPlant}
                    </div>
                    {calculatedBaseSmv === 0 && (
                      <div className="text-xs text-amber-600 mt-1">
                        Tidak ada data SMV untuk kombinasi ini. Bisa tetap disimpan dengan Base SMV = 0.
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-semibold text-slate-700 text-sm">Nama Line</h4>
                  <button type="button" onClick={addNameField} className="text-xs bg-blue-500 text-white rounded px-2 py-1">+ Tambah Nama</button>
                </div>
                <div className="space-y-2">
                  {form.names.map((n, idx) => (
                    <div key={idx} className="flex gap-2">
                      <input className={inp + " flex-1"} value={n} onChange={(e) => updateName(idx, e.target.value)} placeholder={`Nama line ${idx + 1}`} />
                      {form.names.length > 1 && <button type="button" onClick={() => removeNameField(idx)} className="text-red-500 px-2">×</button>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            
            <div className="flex justify-end gap-2 mt-4 pt-3 border-t">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setForm(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={saveForm}>Simpan</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ====== TAB WORK CENTERS ======
function WcTab() {
  const [wcs, setWcs] = useState([]);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");

  const load = () => getAll("workcenters").then((r) => setWcs(r.sort((a, b) => (a.area || "").localeCompare(b.area || "") || (a.name || "").localeCompare(b.name || ""))));
  useEffect(() => { load(); }, []);

  const seed = async () => {
    if (!window.confirm("Seed 21 WC default dengan operatorsRequired?")) return;
    const exMap = new Map((await getAll("workcenters")).map((w) => [w.id, w]));
    for (const [area, branchPlant, name, allowance, operatorsRequired] of WC_SEED) {
      const id = wcIdOf({ branchPlant, name });
      if (!exMap.get(id)) {
        await saveDoc("workcenters", id, {
          area, branchPlant, name, allowance,
          operatorsRequired: operatorsRequired || 1,
          rate: 0, foh: 0, active: true
        });
      }
    }
    load();
    alert("✅ 21 Work Center default tersimpan!");
  };

  const saveForm = async () => {
    if (!form.name || !form.branchPlant) return alert("Nama & BP wajib!");
    const id = form.id || wcIdOf(form);
    await saveDoc("workcenters", id, {
      ...form,
      area: toUpper(form.area),
      branchPlant: toUpper(form.branchPlant),
      name: toUpper(form.name),
      rate: Number(form.rate) || 0,
      foh: Number(form.foh) || 0,
      allowance: Number(form.allowance) || 0,
      operatorsRequired: Number(form.operatorsRequired) || 1,
      active: form.active !== false
    });
    setForm(null);
    load();
  };

  const filtered = useMemo(() => {
    if (!q) return wcs;
    return wcs.filter((w) => `${w.area} ${w.branchPlant} ${w.name}`.toLowerCase().includes(q.toLowerCase()));
  }, [wcs, q]);

  return (
    <div className="bg-white rounded-xl p-4">
      <div className="flex items-center justify-between mb-3 gap-2">
        <div>
          <h3 className="font-bold text-slate-700">Work Centers</h3>
          <p className="text-xs text-slate-500">Kelola Work Center dengan allowance & jumlah operator per mesin.</p>
        </div>
        <div className="flex gap-2">
          <input className={inp + " max-w-xs"} placeholder="Cari WC..." value={q} onChange={(e) => setQ(e.target.value)} />
          <button onClick={() => setForm({ area: "", branchPlant: "", name: "", rate: 0, foh: 0, allowance: 10, operatorsRequired: 1, active: true })} className="bg-amber-500 text-slate-900 rounded px-4 py-1.5 text-sm font-semibold">+ Tambah WC</button>
          <button onClick={seed} className="bg-blue-500 text-white rounded px-4 py-1.5 text-sm font-semibold">Seed Default</button>
        </div>
      </div>

      <div className="overflow-auto max-h-[60vh] border rounded">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 sticky top-0">
            <tr>{["Area", "Branch Plant", "Work Center", "Allowance (%)", "Ops/Mesin", "Status", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map((w) => (
              <tr key={w.id} className="border-t hover:bg-amber-50">
                <td className="px-3 py-1.5">{w.area}</td>
                <td className="px-3 py-1.5 text-slate-500 font-mono text-xs">{w.branchPlant}</td>
                <td className="px-3 py-1.5 font-semibold">{w.name}</td>
                <td className="px-3 py-1.5 font-semibold text-purple-700">{w.allowance ?? "—"}</td>
                <td className="px-3 py-1.5">
                  <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-700">
                    {w.operatorsRequired || 1} org
                  </span>
                </td>
                <td className="px-3 py-1.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${w.active ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-500"}`}>{w.active ? "AKTIF" : "NONAKTIF"}</span>
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">
                  <button className="text-blue-600 mr-2" onClick={() => setForm({ ...w })}>Edit</button>
                  <button className="text-amber-600" onClick={async () => { await patchDoc("workcenters", w.id, { active: !w.active }); load(); }}>{w.active ? "Nonaktifkan" : "Aktifkan"}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[480px]">
            <h3 className="font-bold mb-4">{form.id ? "Edit Work Center" : "Tambah Work Center"}</h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-600">Area
                <input className={inp} value={form.area || ""} onChange={(e) => setForm({ ...form, area: toUpper(e.target.value) })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Branch Plant
                <input className={inp} value={form.branchPlant || ""} onChange={(e) => setForm({ ...form, branchPlant: toUpper(e.target.value) })} />
              </label>
              <label className="text-xs font-semibold text-slate-600 col-span-2">Nama Work Center
                <input className={inp} value={form.name || ""} onChange={(e) => setForm({ ...form, name: toUpper(e.target.value) })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Allowance (%)
                <input type="number" className={inp} value={form.allowance ?? 10} onChange={(e) => setForm({ ...form, allowance: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Jumlah Operator per Mesin
                <input
                  type="number"
                  className={inp}
                  value={form.operatorsRequired ?? 1}
                  onChange={(e) => setForm({ ...form, operatorsRequired: Math.max(1, Number(e.target.value) || 1) })}
                  min="1"
                  max="20"
                />
                <span className="text-[10px] text-slate-400 block mt-0.5">Berapa orang yang operate mesin ini?</span>
              </label>
              <label className="text-xs font-semibold text-slate-600">Rate (optional)
                <input type="number" className={inp} value={form.rate ?? 0} onChange={(e) => setForm({ ...form, rate: e.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">FOH (optional)
                <input type="number" className={inp} value={form.foh ?? 0} onChange={(e) => setForm({ ...form, foh: e.target.value })} />
              </label>
            </div>
            
            <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded text-xs">
              <b>Info:</b> Field <b>"Jumlah Operator per Mesin"</b> akan digunakan di Project Planning untuk menghitung total manpower.
              <br />
              <b>Contoh:</b> Jika SMV = 12 mnt, Takt = 2.5 mnt, Ops/Mesin = 2 → Total Ops = ceil(12/2.5) × 2 = <b>10 orang</b>
            </div>
            
            <div className="flex justify-end gap-2 mt-4">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setForm(null)}>Batal</button>
              <button className="bg-amber-500 rounded px-4 py-1.5 text-sm font-semibold" onClick={saveForm}>Simpan</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}