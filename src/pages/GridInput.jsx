import { useEffect, useState } from "react";
import { getAll, getWhere, batchUpsert } from "../services/db";
import { area, splitOp, joinOp } from "../utils/revision";

const round = (n) => Math.round(n * 1000) / 1000;
const keyOf = (r) => `${r.jenisProduk}|${r.brand}|${r.artikel}|${r.size}|${r.element}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
const base = (r) => round((Number(r.smv) || 0) / (1 + (Number(r.allowance) || 0) / 100));
const draftKey = (name) => "tp.draft." + name;

const toRows = (smv) => {
  const out = new Map();
  [...smv].sort((a, b) => a.element.localeCompare(b.element, "id", { numeric: true })).forEach((r) => {
    if (!out.has(r.element)) out.set(r.element, { element: r.element, wcId: r.wcId || "", t: {} });
    out.get(r.element).t[r.size] = String(base(r));
  });
  return [...out.values()];
};

export default function GridInput() {
  const [ref, setRef] = useState({ articles: [], wcs: [], profiles: [] });
  const [name, setName] = useState("");
  const [existing, setExisting] = useState([]);
  const [rows, setRows] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all(["articles", "workcenters", "sizeMasters"].map(getAll))
      .then(([articles, wcs, profiles]) => setRef({ articles, wcs, profiles })).catch((e) => alert(e.message));
  }, []);
  useEffect(() => {
    if (dirty && name) try { localStorage.setItem(draftKey(name), JSON.stringify(rows)); } catch { /* abaikan */ }
  }, [rows, dirty, name]);

  const art = ref.articles.find((a) => a.namaArtikel === name);
  const names = [...new Set(ref.articles.map((a) => a.namaArtikel))].sort();
  const profile = ref.profiles.find((p) => String(p.jenisProduk).toLowerCase() === String(art?.jenisProduk).toLowerCase());
  const sizes = [...new Set([...(profile?.sizes || ["200 x 090", "200 x 100", "200 x 120", "190 x 140", "200 x 140", "200 x 160", "200 x 180", "200 x 200"]), ...existing.map((r) => r.size)])].sort((a, b) => area(a) - area(b));

  const open = async (n) => {
    setName(n); setRows([]); setExisting([]); setDirty(false);
    if (!n) return;
    setBusy(true);
    try {
      const smv = await getWhere("smv", "artikel", n);
      setExisting(smv);
      let draft = null;
      try { draft = JSON.parse(localStorage.getItem(draftKey(n))); } catch { /* abaikan */ }
      if (draft && window.confirm("Ada draft yang belum disimpan. Lanjutkan draft?")) { setRows(draft); setDirty(true); }
      else setRows(toRows(smv));
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  const copyFrom = async (source) => {
    if (!source || (rows.length && !window.confirm("Ganti isi tabel dengan routing artikel sumber?"))) return;
    const smv = await getWhere("smv", "artikel", source);
    if (!smv.length) return alert("Artikel sumber belum punya SMV.");
    setRows(toRows(smv)); setDirty(true);
  };

  const change = (next) => { setRows(next); setDirty(true); };
  const edit = (i, patch) => change(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  // Tempel blok dari Excel mulai dari sel yang dipilih
  const paste = (e, i, col) => {
    const grid = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    if (grid.length === 1 && grid[0].length === 1) return;
    e.preventDefault();
    const next = rows.map((r) => ({ ...r, t: { ...r.t } }));
    grid.forEach((line, y) => {
      const row = (next[i + y] ||= { element: "", wcId: "", t: {} });
      line.forEach((v, x) => {
        const c = col + x;
        if (c < 2) {
          const part = splitOp(row.element);
          part[c] = v.trim().toUpperCase();
          row.element = joinOp(...part);
        } else if (sizes[c - 2]) row.t[sizes[c - 2]] = v.trim().replace(",", ".");
      });
    });
    change(next);
  };

  const save = async () => {
    const out = [], errors = [], seen = new Set();
    rows.forEach((r, i) => {
      const element = r.element.trim().toUpperCase();
      const filled = sizes.filter((s) => r.t[s] !== undefined && r.t[s] !== "");
      if (!element && !filled.length) return;
      const wc = ref.wcs.find((w) => w.id === r.wcId);
      if (!element) errors.push(`Baris ${i + 1}: nama operasi kosong`);
      if (seen.has(element)) errors.push(`Baris ${i + 1}: operasi dobel`);
      seen.add(element);
      filled.forEach((size) => {
        const time = Number(r.t[size]);
        const old = existing.find((x) => x.element === element && x.size === size);
        if (!(time >= 0)) return errors.push(`Baris ${i + 1}, ${size}: bukan angka`);
        if (old && base(old) === time && (old.wcId || "") === r.wcId) return; // tidak berubah
        if (!wc) return errors.push(`Baris ${i + 1}: work center belum dipilih`);
        const allowance = Number(wc.allowance) || 0;
        const data = { ...(old || { kategori: art.kategori, jenisProduk: art.jenisProduk, brand: art.brand, artikel: art.namaArtikel, globalCode: art.globalCode || "", size, element, pic: art.pic || "", jenisWaktu: "P" }),
          wcId: wc.id, cycle1: time, cycle2: 0, cycle3: 0, cycle4: 0, cycle5: 0, rating: 100, allowanceType: "WC", allowance, ot: time, bt: time, smv: round(time * (1 + allowance / 100)) };
        const { id, updatedAt, ...body } = data;
        out.push({ ...body, docId: id || keyOf(body) });
      });
    });
    if (errors.length) return alert([...new Set(errors)].slice(0, 12).join("\n"));
    if (!out.length) return alert("Tidak ada perubahan.");
    setBusy(true);
    try {
      await batchUpsert("smv", out);
      try { localStorage.removeItem(draftKey(name)); } catch { /* abaikan */ }
      await open(name);
      alert(`${out.length} baris tersimpan.`);
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  return (
    <div className="panel">
      <div className="bar">
        <select value={name} onChange={(e) => open(e.target.value)}>
          <option value="">Pilih artikel…</option>{names.map((n) => <option key={n}>{n}</option>)}
        </select>
        {art && (
          <select value="" onChange={(e) => copyFrom(e.target.value)}>
            <option value="">Salin routing dari…</option>
            {ref.articles.filter((a) => a.jenisProduk === art.jenisProduk && a.namaArtikel !== name).map((a) => <option key={a.id}>{a.namaArtikel}</option>)}
          </select>
        )}
      </div>
      {art && (
        <>
          <p>Isi <b>waktu dasar</b> (menit, sebelum allowance). Allowance mengikuti work center. Blok dari Excel bisa langsung ditempel. Sel kosong tidak disimpan dan tidak menghapus data.</p>
          <div className="scroll"><table>
            <thead><tr><th>No</th><th>Operasi</th><th>Work Center</th><th>Allow %</th>{sizes.map((s) => <th key={s}>{s}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>
                {[0, 1].map((k) => (
                  <td key={k}><input className={k ? "op" : "no"} value={splitOp(r.element)[k]} readOnly={existing.some((x) => x.element === r.element)}
                    onChange={(e) => { const part = splitOp(r.element); part[k] = e.target.value.toUpperCase(); edit(i, { element: joinOp(...part) }); }}
                    onPaste={(e) => paste(e, i, k)} /></td>
                ))}
                <td><select value={r.wcId} onChange={(e) => edit(i, { wcId: e.target.value })}>
                  <option value="">Pilih…</option>{ref.wcs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select></td>
                <td className="auto">{ref.wcs.find((w) => w.id === r.wcId)?.allowance ?? "—"}</td>
                {sizes.map((s, c) => <td key={s}><input className="num" inputMode="decimal" value={r.t[s] ?? ""} onChange={(e) => edit(i, { t: { ...r.t, [s]: e.target.value.replace(",", ".") } })} onPaste={(e) => paste(e, i, c + 2)} /></td>)}
              </tr>
            ))}</tbody>
          </table></div>
          <div className="bar">
            <button onClick={() => change([...rows, { element: "", wcId: "", t: {} }])}>+ Tambah operasi</button>
            <button className="btn" disabled={busy || !dirty} onClick={save}>{busy ? "Memproses…" : "Simpan perubahan"}</button>
          </div>
        </>
      )}
    </div>
  );
}
