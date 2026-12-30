import { canon, checkRange, isOutlier, unknownValues } from "../utils/guard";
import { db, auth } from "../lib/firebase";
import { collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, writeBatch, query, where, orderBy, limit } from "firebase/firestore";

// Cache memori per koleksi: pindah halaman tidak membaca ulang Firestore.
const TTL = 5 * 60 * 1000;
const NO_CACHE = ["users", "overrideRequests"];
const cache = new Map();

export const invalidate = (col) => (col ? cache.delete(col) : cache.clear());

const normSize = (s) => (typeof s === "string" ? s.replace(/(\d)\s*x\s*(\d)/gi, "$1 x $2") : s);
const toRow = (d) => {
  const r = canon({ id: d.id, ...d.data() });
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

// Semua penulisan lewat sini: validasi, konfirmasi timpa, lalu dicatat di auditLog.
const LOGGED = ["articles", "smv", "components", "bomLinks", "elemMap", "workcenters", "lines", "sizeMasters", "picAssignments", "settings", "yamazumi", "productionPlan", "projects", "prodLogs"];
const VOLATILE = ["id", "updatedAt", "createdAt", "docId"];
const stable = (o) => JSON.stringify(o, Object.keys(o || {}).filter((k) => !VOLATILE.includes(k)).sort());

const log = async (col, changes) => {
  if (!LOGGED.includes(col) || !changes.length) return;
  try {
    for (let i = 0; i < changes.length; i += 400) {
      const batch = writeBatch(db);
      changes.slice(i, i + 400).forEach(({ id, before, after }) => batch.set(doc(collection(db, "auditLog")), {
        col, docId: id, before: before || null, after: after || null,
        by: auth.currentUser?.email || "?", at: new Date().toISOString(),
      }));
      await batch.commit();
    }
    invalidate("auditLog");
  } catch (e) { console.error("Audit log gagal (cek firestore.rules):", e); }
};

export const getLog = async (n = 200) => {
  const snap = await getDocs(query(collection(db, "auditLog"), orderBy("at", "desc"), limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

const validate = async (col, items) => {
  items.forEach(({ data }) => checkRange(data));
  if (col !== "articles") return;
  const all = await getAll("articles");
  const code = (a) => String(a.globalCode || "").trim().toUpperCase();
  const seen = new Map(all.map((a) => [code(a), a.id]));
  items.forEach(({ id, data }) => {
    const c = code(data);
    const old = all.find((x) => x.id === id);
    if (old && code(old) === c) return; // dobel warisan tidak menghalangi edit
    if (c && seen.has(c) && seen.get(c) !== id) throw new Error(`Global code ${c} sudah dipakai artikel lain.`);
    seen.set(c, id);
  });
  const renamed = items.map(({ id, data }) => [all.find((a) => a.id === id), data])
    .filter(([old, data]) => old && String(old.namaArtikel).toUpperCase() !== String(data.namaArtikel).toUpperCase());
  const smv = (await Promise.all(renamed.map(([old]) => getWhere("smv", "artikel", old.namaArtikel)))).flat();
  items.forEach(({ id, data }) => {
    const old = all.find((a) => a.id === id);
    const up = (v) => String(v || "").toUpperCase();
    if (old && up(old.namaArtikel) !== up(data.namaArtikel) && smv.some((r) => up(r.artikel) === up(old.namaArtikel)))
      throw new Error("Nama artikel tidak bisa diubah karena sudah punya data SMV.");
  });
};

const confirmNew = async (col, datas) => {
  if (col !== "articles" && col !== "smv") return;
  const list = unknownValues(datas, await getAll(col === "smv" ? "articles" : col),
    col === "articles" ? [["brand", "Brand"], ["pic", "PIC"], ["namaArtikel", "Artikel"]] : [["brand", "Brand"]]);
  const similar = col === "articles" ? list.filter((t) => !t.includes("Artikel baru") || t.includes("mirip")) : list;
  if (similar.length && !window.confirm(`Nilai yang belum ada di master:\n${similar.slice(0, 12).join("\n")}\n\nLanjutkan?`)) throw new Error("Dibatalkan.");
};

const write = async (col, job) => { try { return await job(); } finally { invalidate(col); } };
const oldMap = async (col, datas) => {
  if (!LOGGED.includes(col)) return new Map();
  let rows;
  if (col === "smv") {
    const names = [...new Set(datas.map((d) => d.artikel).filter(Boolean))];
    rows = (await Promise.all(names.map((n) => getWhere("smv", "artikel", n)))).flat();
  } else rows = await getAll(col);
  return new Map(rows.map((r) => [r.id, r]));
};
const oldOne = async (col, id) => (LOGGED.includes(col) ? (await getDocById(col, id)) || undefined : undefined);

const put = async (col, id, data, merge) => {
  const before = await oldOne(col, id);
  const after = canon(merge ? { ...before, ...data } : data);
  await validate(col, [{ id, data: after }]);
  if (!merge) await confirmNew(col, [after]);
  if (col === "prodLogs" && before && !window.confirm("Log tanggal/line/shift ini sudah ada. Timpa?")) throw new Error("Dibatalkan.");
  if (col === "smv" && isOutlier(after) && !window.confirm("Cycle time antar pengamatan berbeda lebih dari 50%. Tetap simpan?")) throw new Error("Dibatalkan.");
  await write(col, () => (merge ? updateDoc(doc(db, col, id), canon(data)) : setDoc(doc(db, col, id), after)));
  await log(col, [{ id, before, after }]);
};

export const saveDoc = (col, id, data) => put(col, id, data, false);
export const patchDoc = (col, id, data) => put(col, id, data, true);

export const removeDoc = async (col, id) => {
  const before = await oldOne(col, id);
  if (col === "articles" && before) {
    const used = (await getWhere("smv", "artikel", before.namaArtikel)).length;
    if (used) throw new Error(`Artikel masih punya ${used} data SMV. Hapus SMV-nya dulu.`);
  }
  if (col === "workcenters" && (await getWhere("smv", "wcId", id)).length) throw new Error("Work center masih dipakai data SMV.");
  if (col === "components" && (await getAll("elemMap")).some((m) => m.producesCode === id)) throw new Error("Komponen masih dipakai mapping elemen.");
  if (["articles", "workcenters", "components", "lines"].includes(col) && before) {
    const name = String(before.namaArtikel || before.name || before.code || id);
    const typed = window.prompt(`Untuk menghapus, ketik: ${name}`);
    if (String(typed || "").trim().toUpperCase() !== name.trim().toUpperCase()) throw new Error("Penghapusan dibatalkan: nama tidak cocok.");
  }
  await write(col, () => deleteDoc(doc(db, col, id)));
  await log(col, [{ id, before }]);
};

export const batchUpsert = async (col, rows, idField = "docId") => {
  const items = rows.map(({ docId, ...rest }) => ({ id: idField === "docId" ? docId : rest[idField], data: canon(rest) }));
  await validate(col, items);
  await confirmNew(col, items.map((i) => i.data));
  const old = await oldMap(col, items.map((i) => i.data));
  const changes = items.map(({ id, data }) => ({ id, before: old.get(id), after: data }))
    .filter((c) => !c.before || stable(c.before) !== stable(c.after));
  if (col === "smv" || col === "articles") {
    const over = changes.filter((c) => c.before).length;
    const odd = col === "smv" ? changes.filter((c) => isOutlier(c.after)).length : 0;
    const names = changes.filter((c) => c.before).slice(0, 8)
      .map((c) => `   - ${c.after.element || c.after.namaArtikel} ${c.after.size || ""}${col === "smv" ? `: ${c.before.smv} → ${c.after.smv}` : ""}`).join("\n");
    if ((over || odd) && !window.confirm(`Pratinjau simpan:\n• Baru: ${changes.length - over}\n• Menimpa: ${over}\n${names}${over > 8 ? "\n   …dan lainnya" : ""}\n• Cycle menyimpang >50%: ${odd}\n\nLanjutkan?`)) throw new Error("Dibatalkan.");
  }
  await write(col, async () => {
    for (let i = 0; i < items.length; i += 400) {
      const batch = writeBatch(db);
      items.slice(i, i + 400).forEach(({ id, data }) => batch.set(doc(db, col, id), data));
      await batch.commit();
    }
  });
  await log(col, changes);
};
