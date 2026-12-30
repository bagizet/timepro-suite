import { collection, getDocs, query, where, orderBy, limit, Timestamp } from "firebase/firestore";
import { db } from "../lib/firebase";

// SMV (puluhan ribu baris) disimpan di perangkat. Berikutnya hanya perubahan dari auditLog yang dibaca.
const FULL_EVERY = 24 * 3600 * 1000; // jaga-jaga: muat penuh sekali sehari
const idb = (mode, action) => new Promise((resolve) => {
  try {
    const open = indexedDB.open("timepro", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const tx = open.result.transaction("kv", mode), req = action(tx.objectStore("kv"));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onabort = () => { open.result.close(); resolve(null); };
    };
  } catch { resolve(null); }
});
const revive = (r) => (r.updatedAt?.seconds !== undefined ? { ...r, updatedAt: new Timestamp(r.updatedAt.seconds, r.updatedAt.nanoseconds) } : r);

export const clearSmvStore = () => idb("readwrite", (s) => s.delete("smv"));

export const loadSmv = async (toRow) => {
  const started = Date.now();
  const saved = await idb("readonly", (s) => s.get("smv"));
  if (saved && started - saved.full < FULL_EVERY) {
    try {
      const since = new Date(saved.at - 10 * 60 * 1000).toISOString(); // toleransi beda jam antar perangkat
      const snap = await getDocs(query(collection(db, "auditLog"), where("at", ">", since), orderBy("at"), limit(5001)));
      if (snap.docs.length <= 5000) {
        const map = new Map(saved.rows.map((r) => [r.id, revive(r)]));
        snap.docs.map((d) => d.data()).filter((l) => l.col === "smv").forEach((l) => {
          if (l.after) map.set(l.docId, toRow({ id: l.docId, data: () => l.after }));
          else map.delete(l.docId);
        });
        const rows = [...map.values()];
        await idb("readwrite", (s) => s.put({ rows: JSON.parse(JSON.stringify(rows)), at: started, full: saved.full }, "smv"));
        return rows;
      }
    } catch (e) { console.warn("Sinkron bertahap gagal, muat penuh:", e); }
  }
  const rows = (await getDocs(collection(db, "smv"))).docs.map(toRow);
  await idb("readwrite", (s) => s.put({ rows: JSON.parse(JSON.stringify(rows)), at: started, full: started }, "smv"));
  return rows;
};
