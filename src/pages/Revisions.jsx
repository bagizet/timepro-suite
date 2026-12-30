import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { getAll, getWhere, getLog, patchDoc, saveDoc, batchUpsert, removeDoc, invalidate } from "../services/db";
import RevCompare from "../components/RevCompare";
import { area, describe, pivot, sortRows, splitOp } from "../utils/revision";
import { useAuth } from "../context/AuthContext";

const same = (a, b) => String(a || "").toUpperCase() === String(b || "").toUpperCase();
const label = (d) => d?.element || d?.namaArtikel || d?.name || d?.code || "";

export default function Revisions() {
  const { user } = useAuth();
  const [tab, setTab] = useState("rev");
  const [data, setData] = useState({ articles: [], smv: [], revs: [], log: [], maps: [], wcs: [] });
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [smv, setSmv] = useState([]);

  const load = async () => {
    invalidate("artRevisions");
    const [articles, revs, maps, wcs, settings] = await Promise.all(["articles", "artRevisions", "elemMap", "workcenters", "settings"].map(getAll));
    setData({ articles, revs, maps, wcs, cost: settings.find((x) => x.id === "cost"), log: await getLog(1000) });
    setSmv(name ? await getWhere("smv", "artikel", name) : []);
  };
  useEffect(() => { load().catch((e) => alert(e.message)); }, []);

  const run = async (job) => {
    setBusy(true);
    try { await job(); await load(); } catch (e) { alert(e.message); }
    setBusy(false);
  };
  useEffect(() => { setSmv([]); if (name) getWhere("smv", "artikel", name).then(setSmv).catch((e) => alert(e.message)); }, [name]);
  const current = smv;
  const history = data.revs.filter((r) => same(r.artikel, name)).sort((a, b) => b.no - a.no);

  const release = () => run(async () => {
    if (!current.length) throw new Error("Artikel ini belum punya data SMV.");
    if (reason.trim().length < 5) throw new Error("Isi alasan revisi (minimal 5 karakter).");
    const no = history.length ? history[0].no + 1 : 0;
    const rows = current.map(({ updatedAt, ...r }) => r);
    await saveDoc("artRevisions", `${name}_${no}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_"),
      { artikel: name, no, status: "Draft", reason: reason.trim(), by: user.name, byEmail: user.email || "", at: new Date().toISOString(), rows });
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

  const own = (rev) => (rev.byEmail ? rev.byEmail === user.email : rev.by === user.name);
  const reject = (rev) => {
    const note = window.prompt("Alasan penolakan:");
    if (note?.trim()) run(() => patchDoc("artRevisions", rev.id, { status: "Ditolak", note: note.trim(), approvedBy: user.name, approvedAt: new Date().toISOString() }));
  };

  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const trash = data.log.filter((l) => !l.after && l.before && l.at >= since);

  const info = { artikel: name, maps: data.maps, wcs: data.wcs, cost: data.cost };
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const printWI = (rev) => {
    const sizes = [...new Set(rev.rows.map((r) => r.size))].sort((a, b) => area(a) - area(b));
    const body = pivot(rev.rows, info).map((r) => `<tr>${[...splitOp(r.element), r.wc, r.code, ...sizes.map((z) => r.smv[z] ?? "")].map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("");
    const w = window.open("", "_blank");
    if (!w) return alert("Izinkan pop-up untuk mencetak.");
    w.document.write(`<title>WI ${esc(rev.artikel)} Rev ${rev.no}</title><style>@page{size:A4 landscape;margin:10mm}body{font:11px Arial}table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:3px 5px}thead{display:table-header-group}</style>
      <h2>Instruksi Kerja — ${esc(rev.artikel)}</h2><p>Rev ${String(rev.no).padStart(2, "0")} · Disetujui ${esc(rev.approvedBy)}, ${new Date(rev.approvedAt).toLocaleDateString("id-ID")} · SMV dalam menit</p>
      <table><thead><tr>${["No", "Operasi", "Work Center", "Parent Code", ...sizes].map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`);
    w.document.close();
    w.print();
  };

  const excel = (rev) => {
    const sizes = [...new Set(rev.rows.map((r) => r.size))].sort((a, b) => area(a) - area(b));
    const head = (r) => { const d = describe(r, info); return { No: splitOp(r.element)[0], Operasi: splitOp(r.element)[1], "Work Center": d.wc, "Parent Code": d.code }; };
    const detail = sortRows(rev.rows).sort((a, b) => area(a.size) - area(b.size)).map((r) => ({ Ukuran: r.size, ...head(r), Cycle1: r.cycle1, Cycle2: r.cycle2, Cycle3: r.cycle3, Cycle4: r.cycle4, Cycle5: r.cycle5, Rating: r.rating, Allowance: r.allowance, SMV: r.smv }));
    const matrix = pivot(rev.rows, info).map((r) => ({ No: splitOp(r.element)[0], Operasi: splitOp(r.element)[1], "Work Center": r.wc, "Parent Code": r.code, ...Object.fromEntries(sizes.map((z) => [z, r.smv[z] ?? ""])) }));
    const wb = XLSX.utils.book_new();
    for (const [title, rows] of [["Matriks", matrix], ["Detail", detail]]) {
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = Object.keys(rows[0]).map((k) => ({ wch: k === "Operasi" || k === "Work Center" ? 34 : k === "No" ? 7 : 16 }));
      ws["!autofilter"] = { ref: ws["!ref"] };
      XLSX.utils.book_append_sheet(wb, ws, title);
    }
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
              <tr key={r.id}><td>{String(r.no).padStart(2, "0")}</td><td>{new Date(r.at).toLocaleString("id-ID")}</td><td>{r.by}</td><td>{r.reason}</td><td>{r.status === "Disetujui" ? `Disetujui · ${r.approvedBy}` : r.status === "Ditolak" ? `Ditolak · ${r.approvedBy}: ${r.note}` : "Draft"}</td>
                <td>
                  {r.status === "Draft" && !own(r) && (<>
                    <button disabled={busy} onClick={() => approve(r)}>Setujui</button>
                    <button disabled={busy} onClick={() => reject(r)}>Tolak</button></>)}
                  <button onClick={() => setView({ title: `Rev ${r.no} dibanding Rev ${history[i + 1]?.no ?? "—"}`, prev: history[i + 1]?.rows || [], next: r.rows })}>Perubahan</button>
                  <button onClick={() => setView({ title: `Kondisi sekarang dibanding Rev ${r.no}`, prev: r.rows, next: current })}>vs Sekarang</button>
                  <button onClick={() => excel(r)}>Excel</button>
                  {r.status === "Disetujui" && <button onClick={() => printWI(r)}>Cetak WI</button>}
                  <button disabled={busy} onClick={() => restore(r)}>Pulihkan</button>
                </td></tr>
            ))}</tbody></table>
          {view && <RevCompare {...view} info={info} />}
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
