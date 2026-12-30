import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { getAll, getLog, patchDoc, saveDoc, batchUpsert, removeDoc, invalidate } from "../services/db";
import { useAuth } from "../context/AuthContext";

const keyOf = (r) => `${r.element} · ${r.size}`;
const same = (a, b) => String(a || "").toUpperCase() === String(b || "").toUpperCase();
const diff = (prev, next) => {
  const a = new Map(prev.map((r) => [keyOf(r), r.smv])), b = new Map(next.map((r) => [keyOf(r), r.smv]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).map((k) => [k, a.get(k) ?? "—", b.get(k) ?? "—"]);
};
const label = (d) => d?.element || d?.namaArtikel || d?.name || d?.code || "";

export default function Revisions() {
  const { user } = useAuth();
  const [tab, setTab] = useState("rev");
  const [data, setData] = useState({ articles: [], smv: [], revs: [], log: [] });
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    invalidate("artRevisions");
    const [articles, smv, revs] = await Promise.all(["articles", "smv", "artRevisions"].map(getAll));
    setData({ articles, smv, revs, log: await getLog(1000) });
  };
  useEffect(() => { load().catch((e) => alert(e.message)); }, []);

  const run = async (job) => {
    setBusy(true);
    try { await job(); await load(); } catch (e) { alert(e.message); }
    setBusy(false);
  };
  const current = data.smv.filter((r) => same(r.artikel, name));
  const history = data.revs.filter((r) => same(r.artikel, name)).sort((a, b) => b.no - a.no);

  const release = () => run(async () => {
    if (!current.length) throw new Error("Artikel ini belum punya data SMV.");
    if (reason.trim().length < 5) throw new Error("Isi alasan revisi (minimal 5 karakter).");
    const no = history.length ? history[0].no + 1 : 0;
    const rows = current.map(({ updatedAt, ...r }) => r);
    await saveDoc("artRevisions", `${name}_${no}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_"),
      { artikel: name, no, status: "Draft", reason: reason.trim(), by: user.name, at: new Date().toISOString(), rows });
    setReason("");
  });

  const restore = (rev) => window.confirm(`Pulihkan SMV ${name} ke Rev ${rev.no}? Elemen yang tidak ada di revisi itu akan dihapus.`) && run(async () => {
    await batchUpsert("smv", rev.rows.map(({ id, ...r }) => ({ docId: id, ...r })));
    const keep = new Set(rev.rows.map((r) => r.id));
    for (const r of current) if (!keep.has(r.id)) await removeDoc("smv", r.id);
  });

  const undo = (l) => window.confirm(`Kembalikan "${label(l.before)}" ke nilai sebelumnya?`) && run(async () => {
    const { id, ...before } = l.before;
    await saveDoc(l.col, l.docId, before);
  });

  const approve = (rev) => window.confirm(`Setujui Rev ${rev.no} untuk ${rev.artikel}?`) && run(() =>
    patchDoc("artRevisions", rev.id, { status: "Disetujui", approvedBy: user.name, approvedAt: new Date().toISOString() }));

  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const trash = data.log.filter((l) => !l.after && l.before && l.at >= since);

  const excel = (rev) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rev.rows.map((r) => ({ Elemen: r.element, Ukuran: r.size, Cycle1: r.cycle1, Cycle2: r.cycle2, Cycle3: r.cycle3, Cycle4: r.cycle4, Cycle5: r.cycle5, Rating: r.rating, Allowance: r.allowance, SMV: r.smv }))), "Revisi");
    XLSX.writeFile(wb, `${rev.artikel}_Rev${String(rev.no).padStart(2, "0")}.xlsx`);
  };

  return (
    <div className="panel">
      <div className="seg">
        <button className={tab === "rev" ? "on" : ""} onClick={() => setTab("rev")}>Revisi Artikel</button>
        <button className={tab === "log" ? "on" : ""} onClick={() => setTab("log")}>Log Perubahan</button>
        <button className={tab === "trash" ? "on" : ""} onClick={() => setTab("trash")}>Tempat Sampah</button>
      </div>
      {tab === "rev" ? (
        <>
          <div className="bar">
            <select value={name} onChange={(e) => { setName(e.target.value); setView(null); }}>
              <option value="">Pilih artikel…</option>
              {[...new Set(data.articles.map((a) => a.namaArtikel))].sort().map((n) => <option key={n}>{n}</option>)}
            </select>
            <input placeholder="Alasan revisi" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className="btn" disabled={!name || busy} onClick={release}>Rilis Revisi</button>
          </div>
          <table><thead><tr><th>Rev</th><th>Tanggal</th><th>Oleh</th><th>Alasan</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>{history.map((r, i) => (
              <tr key={r.id}><td>{String(r.no).padStart(2, "0")}</td><td>{new Date(r.at).toLocaleString("id-ID")}</td><td>{r.by}</td><td>{r.reason}</td><td>{r.status === "Disetujui" ? `Disetujui · ${r.approvedBy}` : "Draft"}</td>
                <td>
                  {r.status !== "Disetujui" && user.role === "admin" && <button disabled={busy} onClick={() => approve(r)}>Setujui</button>}
                  <button onClick={() => setView({ title: `Rev ${r.no} dibanding Rev ${history[i + 1]?.no ?? "—"}`, list: diff(history[i + 1]?.rows || [], r.rows) })}>Perubahan</button>
                  <button onClick={() => setView({ title: `Kondisi sekarang dibanding Rev ${r.no}`, list: diff(r.rows, current) })}>vs Sekarang</button>
                  <button onClick={() => excel(r)}>Excel</button>
                  <button disabled={busy} onClick={() => restore(r)}>Pulihkan</button>
                </td></tr>
            ))}</tbody></table>
          {view && (<><h3>{view.title}: {view.list.length} perbedaan</h3>
            <table><thead><tr><th>Elemen · Ukuran</th><th>SMV lama</th><th>SMV baru</th></tr></thead>
              <tbody>{view.list.map(([k, a, b]) => <tr key={k}><td>{k}</td><td>{a}</td><td>{b}</td></tr>)}</tbody></table></>)}
        </>
      ) : (
        <table><thead><tr><th>Waktu</th><th>Oleh</th><th>Data</th><th>Aksi</th><th>Nama</th><th>SMV</th><th /></tr></thead>
          <tbody>{(tab === "trash" ? trash : data.log.slice(0, 200)).map((l) => (
            <tr key={l.id}><td>{new Date(l.at).toLocaleString("id-ID")}</td><td>{l.by}</td><td>{l.col}</td>
              <td>{!l.before ? "Tambah" : !l.after ? "Hapus" : "Ubah"}</td><td>{label(l.after || l.before)}</td>
              <td>{l.col === "smv" ? `${l.before?.smv ?? "—"} → ${l.after?.smv ?? "—"}` : ""}</td>
              <td>{l.before && <button disabled={busy} onClick={() => undo(l)}>Kembalikan</button>}</td></tr>
          ))}</tbody></table>
      )}
    </div>
  );
}
