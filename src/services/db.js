import { db } from "../lib/firebase";
import { collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, writeBatch, query, where } from "firebase/firestore";

// Cache memori per koleksi: pindah halaman tidak membaca ulang Firestore.
const TTL = 5 * 60 * 1000;
const NO_CACHE = ["users", "overrideRequests"];
const cache = new Map();

export const invalidate = (col) => (col ? cache.delete(col) : cache.clear());

const normSize = (s) => (typeof s === "string" ? s.replace(/(\d)\s*x\s*(\d)/gi, "$1 x $2") : s);
const toRow = (d) => {
  const r = { id: d.id, ...d.data() };
  if (r.size) r.size = normSize(r.size);
  if (r.baseSize) r.baseSize = normSize(r.baseSize);
  if (Array.isArray(r.sizes)) r.sizes = r.sizes.map(normSize);
  return r;
};

export const getAll = async (col) => {
  let hit = cache.get(col);
  if (!hit || Date.now() - hit.at > TTL || NO_CACHE.includes(col)) {
    hit = { at: Date.now(), rows: getDocs(collection(db, col)).then((s) => s.docs.map(toRow)) };
    cache.set(col, hit);
    hit.rows.catch(() => cache.delete(col));
  }
  return (await hit.rows).slice();
};

export const getDocById = async (col, id) => {
  const snap = await getDoc(doc(db, col, id));
  return snap.exists() ? toRow(snap) : null;
};

export const getWhere = async (col, field, value) => {
  if (cache.has(col)) return (await getAll(col)).filter((r) => r[field] === value);
  const snap = await getDocs(query(collection(db, col), where(field, "==", value)));
  return snap.docs.map(toRow);
};

const write = async (col, job) => { try { return await job(); } finally { invalidate(col); } };
export const saveDoc = (col, id, data) => write(col, () => setDoc(doc(db, col, id), data));
export const patchDoc = (col, id, data) => write(col, () => updateDoc(doc(db, col, id), data));
export const removeDoc = (col, id) => write(col, () => deleteDoc(doc(db, col, id)));
export const batchUpsert = (col, rows, idField = "docId") => write(col, async () => {
  for (let i = 0; i < rows.length; i += 400) {
    const batch = writeBatch(db);
    rows.slice(i, i + 400).forEach((r) => {
      const { docId, ...rest } = r;
      batch.set(doc(db, col, r[idField]), rest);
    });
    await batch.commit();
  }
});
