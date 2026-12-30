// Aturan pencegah human error. Dipakai terpusat oleh services/db.js.
const TREE = {
  Mattress: ["Spring Mattress", "Foam Mattress", "Rebounded Mattress", "Topper", "Travel Bed"],
  Multibed: ["Headboard", "Divan", "Single Bed", "MB", "3in1", "2in1"],
  Accessories: ["Sofa", "Mattress Protector", "Bed Linen", "Display Kit", "Baby Product", "Pillow", "Bolster"],
};
const clean = (v) => v.trim().replace(/\s+/g, " ");
const pick = (list, v) => list.find((x) => x.toLowerCase() === clean(v).toLowerCase()) || clean(v);
const KINDS = Object.values(TREE).flat();

export const canon = (row) => {
  const r = { ...row };
  if (typeof r.kategori === "string") r.kategori = pick(Object.keys(TREE), r.kategori);
  if (typeof r.jenisProduk === "string") r.jenisProduk = pick(KINDS, r.jenisProduk);
  for (const k of ["brand", "pic"]) if (typeof r[k] === "string") r[k] = clean(r[k]).toUpperCase();
  return r;
};

const RANGE = { rating: [50, 150], allowance: [0, 50], cycle1: [0, 600], cycle2: [0, 600], cycle3: [0, 600], cycle4: [0, 600], cycle5: [0, 600], smv: [0, 600], qty: [0, 100000], opsPerMachine: [0, 20], rate: [0, 1e7], foh: [0, 500] };
export const checkRange = (row) => {
  for (const [k, [min, max]] of Object.entries(RANGE)) {
    const v = row[k];
    if (v !== undefined && v !== "" && v !== null && !(Number(v) >= min && Number(v) <= max))
      throw new Error(`Nilai "${k}" = ${v} di luar batas wajar (${min}–${max})${row.element ? " pada " + row.element : ""}.`);
  }
};

export const isOutlier = (row) => {
  const c = [1, 2, 3, 4, 5].map((n) => Number(row["cycle" + n])).filter((v) => v > 0);
  return c.length > 1 && Math.max(...c) / Math.min(...c) > 1.5;
};

// Jarak edit, untuk menangkap salah ketik seperti "FAZIL" vs "FAZL".
const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};
// Mengembalikan peringatan untuk nilai BARU yang belum ada di data.
export const unknownValues = (items, existing, fields) => fields.flatMap(([field, title]) => {
  const norm = (v) => String(v || "").trim().toUpperCase();
  const known = [...new Set(existing.map((r) => norm(r[field])).filter(Boolean))];
  if (!known.length) return [];
  return [...new Set(items.map((r) => norm(r[field])).filter((v) => v && !known.includes(v)))].map((v) => {
    const near = known.find((k) => k.length > 3 && distance(k, v) <= (field === "namaArtikel" ? 1 : 2));
    return `• ${title} baru: ${v}${near ? ` (mirip "${near}", salah ketik?)` : ""}`;
  });
});
