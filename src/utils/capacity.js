import { round3 } from "./calc";

export const parseSize = (item) => {
  const s = (item || "").replace(/\D/g, "").slice(-6);
  return s.length === 6 ? `${s.slice(0, 3)} x ${s.slice(3)}` : "";
};

export const matchArtikelByCode = (articles, item) => {
  let best = null;
  (articles || []).forEach((a) => {
    if (a.globalCode && (item || "").toUpperCase().startsWith(String(a.globalCode).toUpperCase())) {
      if (!best || a.globalCode.length > best.globalCode.length) best = a;
    }
  });
  return best || null;
};

export const rowsFor = (smvRows, artikel, size) =>
  (smvRows || []).filter((r) => r.artikel === artikel && (r.size === size || r.size === "SEMUA"));

export const totalSmv = (smvRows, artikel, size) =>
  round3(rowsFor(smvRows, artikel, size).reduce((s, r) => s + (Number(r.smv) || 0), 0));

export const wcLoad = (smvRows, artikel, size, wcId) =>
  round3(rowsFor(smvRows, artikel, size).filter((r) => (r.wcId || "") === wcId)
    .reduce((s, r) => s + (Number(r.smv) || 0), 0));

// CT bottleneck per pcs = beban WC terberat milik branch plant bp
export const bottleneckBP = (smvRows, artikel, size, wcs, bp) => {
  const rows = rowsFor(smvRows, artikel, size);
  const wcIds = [...new Set(rows.map((r) => r.wcId).filter(Boolean))];
  const inBp = wcIds.filter((id) => (wcs || []).some((w) => w.id === id && w.branchPlant === bp));
  const pool = inBp.length ? inBp : wcIds;
  let best = { wcId: null, ct: 0 };
  pool.forEach((id) => {
    const v = wcLoad(smvRows, artikel, size, id);
    if (v > best.ct) best = { wcId: id, ct: v };
  });
  if (!best.ct) best = { wcId: null, ct: totalSmv(smvRows, artikel, size) };
  return best;
};

// CT acuan produk acuan di work center wcId (fallback: total SMV per pcs)
export const refCt = (smvRows, artikel, size, wcId) => {
  const v = wcLoad(smvRows, artikel, size, wcId);
  return v > 0 ? v : totalSmv(smvRows, artikel, size);
};