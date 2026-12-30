import { clearSmvStore } from "../services/smvStore";
import { useEffect, useState } from "react";
import { invalidate, getAll, patchDoc, removeDoc } from "../services/db";
import { useAuth } from "../context/AuthContext";
import { db } from "../lib/firebase";
import { doc, writeBatch } from "firebase/firestore";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";

const RESET_COLLECTIONS = ["articles", "pics", "smv", "components", "bomLinks", "elemMap", "workcenters", "settings",
  "smv_history", "lines", "sizeMasters", "picAssignments", "codeExceptions", "yamazumi", "prodConfig", "productionPlan", "projects", "prodLogs", "overrideRequests"];
const ROLES = ["admin", "ie", "accounting", "viewer", "ppc", "production"];

const toSortableDate = (val) => {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (val.seconds) return new Date(val.seconds * 1000).toISOString();
  if (val.toDate) return val.toDate().toISOString();
  return String(val);
};

const roleBadge = (r) => ({
  admin: "bg-green-100 text-green-700", ie: "bg-purple-100 text-purple-700",
  accounting: "bg-blue-100 text-blue-700", viewer: "bg-gray-100 text-gray-700",
  ppc: "bg-teal-100 text-teal-700", production: "bg-indigo-100 text-indigo-700",
  blocked: "bg-red-100 text-red-700",
}[r] || "bg-yellow-100 text-yellow-700");

export default function Approvals() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [reqs, setReqs] = useState([]);
  const [modal, setModal] = useState(false);
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [filterRole, setFilterRole] = useState("all");

  const load = async () => {
    const allUsers = await getAll("users");
    const sorted = [...allUsers].sort((a, b) => toSortableDate(b.createdAt).localeCompare(toSortableDate(a.createdAt)));
    setUsers(sorted);
    const reqsData = await getAll("overrideRequests");
    setReqs(reqsData.sort((a, b) => toSortableDate(b.updatedAt).localeCompare(toSortableDate(a.updatedAt))));
  };
  useEffect(() => { load(); }, []);

  const setRole = async (id, role) => { await patchDoc("users", id, { role }); load(); };

  const deleteUser = async (id, name) => {
    if (!window.confirm(`Hapus user "${name}" dari sistem?`)) return;
    await removeDoc("users", id);
    load();
  };

  const clearCollection = async (name) => {
    const docs = await getAll(name);
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => batch.delete(doc(db, name, d.id)));
      await batch.commit();
      invalidate(name);
      if (name === "smv") await clearSmvStore();
    }
  };

  const doBackup = async () => {
    setBusy(true);
    const backup = {};
    const failed = [];
    for (const col of [...RESET_COLLECTIONS, "auditLog", "artRevisions"]) {
      try { backup[col] = await getAll(col); }
      catch (e) { failed.push(`${col} (${e.code || e.message})`); }
    }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `TIMEPRO_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (!failed.length) localStorage.setItem("tp.lastBackup", Date.now());
    setBusy(false);
    if (failed.length) alert(`Backup terunduh, TETAPI koleksi ini gagal dibaca dan tidak ikut:\n${failed.join("\n")}`);
  };

  const doReset = async () => {
    setBusy(true); setErr("");
    try {
      const { auth } = await import("../lib/firebase");
      const cred = EmailAuthProvider.credential(auth.currentUser.email, password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      for (const c of RESET_COLLECTIONS) await clearCollection(c);
      setModal(false); setPassword("");
      alert("SEMUA data operasional berhasil direset. Akun users tetap utuh.");
      load();
    } catch (e) { setErr("Reset gagal: " + e.message); }
    setBusy(false);
  };

  const filteredUsers = filterRole === "all" ? users : users.filter((u) => (u.role || "(kosong)") === filterRole);

  const roleCounts = {
    all: users.length,
    admin: users.filter((u) => u.role === "admin").length,
    ie: users.filter((u) => u.role === "ie").length,
    accounting: users.filter((u) => u.role === "accounting").length,
    viewer: users.filter((u) => u.role === "viewer").length,
    ppc: users.filter((u) => u.role === "ppc").length,
    production: users.filter((u) => u.role === "production").length,
    pending: users.filter((u) => !u.role || u.role === "pending").length,
    blocked: users.filter((u) => u.role === "blocked").length,
  };

  const formatDate = (val) => {
    if (!val) return "-";
    if (typeof val === "string") return val.slice(0, 10);
    if (val.seconds) return new Date(val.seconds * 1000).toLocaleDateString("id-ID");
    if (val.toDate) return val.toDate().toLocaleDateString("id-ID");
    return String(val).slice(0, 10);
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-slate-800">Approvals & Manajemen Akses</h2>
        <button onClick={load} className="bg-blue-500 hover:bg-blue-600 text-white rounded px-3 py-1.5 text-sm font-semibold"> Refresh Data</button>
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
        <h3 className="font-bold text-blue-700 mb-2">Ringkasan Role</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="bg-white px-2 py-1 rounded border">Total: <b>{roleCounts.all}</b></span>
          <span className="bg-green-100 px-2 py-1 rounded">Admin: {roleCounts.admin}</span>
          <span className="bg-purple-100 px-2 py-1 rounded">IE: {roleCounts.ie}</span>
          <span className="bg-blue-100 px-2 py-1 rounded">Accounting: {roleCounts.accounting}</span>
          <span className="bg-teal-100 px-2 py-1 rounded">PPC: {roleCounts.ppc}</span>
          <span className="bg-indigo-100 px-2 py-1 rounded">Production: {roleCounts.production}</span>
          <span className="bg-gray-100 px-2 py-1 rounded">Viewer: {roleCounts.viewer}</span>
          <span className="bg-yellow-100 px-2 py-1 rounded">Pending/Kosong: {roleCounts.pending}</span>
          <span className="bg-red-100 px-2 py-1 rounded">Blocked: {roleCounts.blocked}</span>
        </div>
      </div>

      <div className="bg-white rounded-xl p-4">
        <div className="flex items-center gap-3 mb-3">
          <label className="text-sm font-semibold text-slate-700">Filter Role:</label>
          <select className="border rounded px-3 py-1.5 text-sm" value={filterRole} onChange={(e) => setFilterRole(e.target.value)}>
            <option value="all">Semua ({roleCounts.all})</option>
            <option value="pending">Pending/Kosong ({roleCounts.pending})</option>
            <option value="admin">Admin ({roleCounts.admin})</option>
            <option value="ie">IE ({roleCounts.ie})</option>
            <option value="accounting">Accounting ({roleCounts.accounting})</option>
            <option value="ppc">PPC ({roleCounts.ppc})</option>
            <option value="production">Production ({roleCounts.production})</option>
            <option value="viewer">Viewer ({roleCounts.viewer})</option>
            <option value="blocked">Blocked ({roleCounts.blocked})</option>
          </select>
        </div>

        {filteredUsers.length === 0 ? (
          <p className="text-sm text-slate-500">Tidak ada user dengan role "{filterRole}".</p>
        ) : (
          <div className="overflow-auto max-h-[50vh]">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 sticky top-0">
                <tr>{["Nama", "Email", "Role", "Daftar", "Aksi"].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="border-t hover:bg-amber-50">
                    <td className="px-3 py-1.5 font-semibold">{u.name || "(no name)"}</td>
                    <td className="px-3 py-1.5">{u.email || "(no email)"}</td>
                    <td className="px-3 py-1.5">
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold ${roleBadge(u.role)}`}>{u.role || "pending"}</span>
                    </td>
                    <td className="px-3 py-1.5 text-xs text-slate-500">{formatDate(u.createdAt)}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      {u.id !== user.uid ? (
                        <>
                          <select className="border rounded px-2 py-1 text-xs mr-1" value={u.role || ""} onChange={(e) => setRole(u.id, e.target.value)}>
                            <option value="">(set role)</option>
                            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                            <option value="blocked">blocked</option>
                          </select>
                          <button className="text-red-600 text-xs" onClick={() => deleteUser(u.id, u.name || u.email)}>🗑️</button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400 italic">(akun kamu)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl p-4">
        <h3 className="font-bold text-slate-700 mb-2">Override Requests</h3>
        {reqs.length === 0 ? <p className="text-sm text-slate-500">Belum ada.</p> : (
          <table className="w-full text-sm">
            <thead className="bg-slate-100"><tr>{["Tanggal", "Komponen", "Artikel", "Alasan", "Status", ""].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
            <tbody>
              {reqs.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-1.5">{formatDate(r.updatedAt)}</td>
                  <td className="px-3 py-1.5 font-mono">{r.component}</td>
                  <td className="px-3 py-1.5">{r.artikel}</td>
                  <td className="px-3 py-1.5">{r.reason}</td>
                  <td className="px-3 py-1.5">
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold ${r.status === "PENDING" ? "bg-yellow-100 text-yellow-700" : r.status === "APPROVED" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>{r.status}</span>
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {r.status === "PENDING" && (<>
                      <button className="text-green-700 mr-2" onClick={async () => { await patchDoc("overrideRequests", r.id, { status: "APPROVED" }); load(); }}>Setujui</button>
                      <button className="text-red-600" onClick={async () => { await patchDoc("overrideRequests", r.id, { status: "REJECTED" }); load(); }}>Tolak</button>
                    </>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="bg-red-50 border border-red-200 rounded-xl p-4">
        <h3 className="font-bold text-red-700 mb-1">Danger Zone</h3>
        <p className="text-sm text-red-600 mb-3">Hapus data operasional untuk trial dari nol. Users aman.</p>
        <div className="flex gap-2">
          <button onClick={doBackup} disabled={busy} className="bg-blue-600 hover:bg-blue-700 text-white font-bold rounded px-4 py-2 text-sm">Download Backup JSON</button>
          <button onClick={() => { setModal(true); setErr(""); setPassword(""); }} className="bg-red-600 hover:bg-red-700 text-white font-bold rounded px-4 py-2 text-sm">Reset All Data…</button>
        </div>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-[420px]">
            <h3 className="font-bold text-red-700 mb-2">Konfirmasi Reset</h3>
            <p className="text-sm text-slate-600 mb-3">Masukkan password admin (<span className="font-mono text-xs">{user.email}</span>):</p>
            {err && <div className="mb-3 text-sm text-red-600 bg-red-50 p-2 rounded">{err}</div>}
            <input type="password" autoFocus className="w-full border rounded px-3 py-2 mb-4" placeholder="Password..." value={password} onChange={(e) => setPassword(e.target.value)} />
            <div className="flex justify-end gap-2">
              <button className="border rounded px-4 py-1.5 text-sm" onClick={() => setModal(false)}>Batal</button>
              <button disabled={busy || !password} onClick={doReset} className="bg-red-600 text-white rounded px-4 py-1.5 text-sm font-bold">YA, RESET</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}