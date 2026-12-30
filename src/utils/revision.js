const up = (s) => String(s || "").toUpperCase();
export const area = (size) => (String(size).match(/\d+/g) || []).slice(-2).reduce((t, n) => t * Number(n), 1);
const byOp = (a, b) => a.element.localeCompare(b.element, "id", { numeric: true });
export const sortRows = (rows) => [...rows].sort((a, b) => byOp(a, b) || area(a.size) - area(b.size));

// info: { artikel, maps (elemMap), wcs (workcenters) }
export const describe = (r, { artikel, maps, wcs }) => ({
  wc: wcs.find((w) => w.id === r.wcId)?.name || "",
  code: maps.find((m) => up(m.artikel) === up(artikel) && up(m.element) === up(r.element))?.producesCode || "",
});

export const pivot = (rows, info) => {
  const out = new Map();
  sortRows(rows).forEach((r) => {
    if (!out.has(r.element)) out.set(r.element, { element: r.element, ...describe(r, info), allowance: r.allowance, smv: {} });
    out.get(r.element).smv[r.size] = r.smv;
  });
  return [...out.values()];
};

// "O-1 - QUILTING" -> ["O-1", "QUILTING"]
export const splitOp = (element) => String(element || "").match(/^(\S{0,8}) - (.*)$/)?.slice(1) || ["", String(element || "")];
export const joinOp = (no, name) => (no ? `${no} - ${name}` : name);
