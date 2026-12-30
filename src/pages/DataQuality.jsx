import { useEffect, useState } from "react";
import { getAll, getWhere, saveDoc, batchUpsert } from "../services/db";
import { useAuth } from "../context/AuthContext";

const round = (n) => Math.round(n * 1000) / 1000;

export default function DataQuality() {
  const { user } = useAuth();
  const [ref, setRef] = useState({ articles: [], wcs: [] });
  const [name, setName] = useState("");
  const [rows, setRows] = useState([]);
  const [target, setTarget] = useState("");
  const [fixWc, setFixWc] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all(["articles", "workcenters"].map(getAll)).then(([articles, wcs]) => setRef({ articles, wcs })).catch((e) => alert(e.message));
  }, []);

  const open = async (n) => {
    setName(n); setRows([]);
    if (n) try { setRows(await getWhere("smv", "artikel", n)); } catch (e) { alert(e.message); }
  };
  const wcOf = (id) => ref.wcs.find((w) => w.id === id);
  // Waktu dasar dipertahankan; hanya allowance (dan WC yang hilang) yang diganti.
  const changes = rows.flatMap((r) => {
    const wc = wcOf(r.wcId) || wcOf(fixWc);
    const next = target !== "" ? Number(target) : Number(wc?.allowance ?? r.allowance);
    const moveWc = !wcOf(r.wcId) && fixWc;
    if (!moveWc && next === Number(r.allowance)) return [];
    const bt = (Number(r.smv) || 0) / (1 + (Number(r.allowance) || 0) / 100);
    const { id, updatedAt, ...body } = r;
    return [{ ...body, docId: id, wcId: moveWc ? fixWc : r.wcId, allowance: next, allowanceType: target !== "" ? "Manual" : "WC", smv: round(bt * (1 + next / 100)) }];
  });
  const total = (list) => round(list.reduce((t, r) => t + (Number(r.smv) || 0), 0));
  const after = rows.map((r) => changes.find((c) => c.docId === r.id) || r);
  const count = (fn) => rows.filter(fn).length;

  const apply = async () => {
    setBusy(true);
    try {
      const revs = (await getAll("artRevisions")).filter((r) => r.artikel === name);
      const no = revs.length ? Math.max(...revs.map((r) => r.no)) + 1 : 0;
      // salinan kondisi lama dulu; kalau gagal, perubahan tidak dijalankan
      await saveDoc("artRevisions", `${name}_${no}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_"), {
        artikel: name, no, status: "Draft", reason: "Otomatis: kondisi sebelum hitung ulang", by: user.name, byEmail: user.email || "",
        at: new Date().toISOString(), rows: rows.map(({ updatedAt, ...r }) => r),
      });
      await batchUpsert("smv", changes);
      await open(name);
      alert(`Selesai. Kondisi lama tersimpan sebagai Rev ${no}.`);
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  const codes = new Map();
  ref.articles.forEach((a) => a.globalCode && codes.set(a.globalCode, [...(codes.get(a.globalCode) || []), a.namaArtikel]));
  const dupes = [...codes].filter(([, list]) => list.length > 1).sort();

  return (
    <div className="panel">
      <p>Perbaiki allowance dan work center yang hilang per artikel. Kondisi lama otomatis disimpan sebagai revisi.</p>
      <div className="bar">
        <select value={name} onChange={(e) => open(e.target.value)}>
          <option value="">Pilih artikel…</option>{[...new Set(ref.articles.map((a) => a.namaArtikel))].sort().map((n) => <option key={n}>{n}</option>)}
        </select>
        <input type="number" min="0" max="50" placeholder="Allowance % (kosong = ikut master WC)" value={target} onChange={(e) => setTarget(e.target.value)} />
        <select value={fixWc} onChange={(e) => setFixWc(e.target.value)}>
          <option value="">Work center pengganti (bila hilang)</option>{ref.wcs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </div>
      {name && (
        <table><tbody>
          <tr><th>Jumlah baris SMV</th><td>{rows.length}</td></tr>
          <tr><th>Allowance saat ini</th><td>{[...new Set(rows.map((r) => r.allowance))].map((a) => `${a}% (${count((r) => r.allowance === a)} baris)`).join(", ")}</td></tr>
          <tr><th>Tanpa work center</th><td>{count((r) => !wcOf(r.wcId))}</td></tr>
          <tr><th>SMV nol (isi lewat Input SMV Grid)</th><td>{count((r) => !r.smv)}</td></tr>
          <tr><th>Akan berubah</th><td>{changes.length} baris</td></tr>
          <tr><th>Total SMV semua ukuran</th><td>{total(rows)} → <b>{total(after)}</b> menit</td></tr>
        </tbody></table>
      )}
      <div><button className="btn" disabled={busy || !changes.length} onClick={apply}>{busy ? "Memproses…" : "Terapkan"}</button></div>
      {dupes.length > 0 && (<>
        <h3>Global code dobel: {dupes.length} (perbaiki di Master Data)</h3>
        <table><tbody>{dupes.map(([c, list]) => <tr key={c}><th>{c}</th><td>{list.join(" · ")}</td></tr>)}</tbody></table>
      </>)}
    </div>
  );
}
