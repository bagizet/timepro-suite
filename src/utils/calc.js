export const ALLOWANCE_DEFAULTS = [
  { id: "SEWING", label: "Jahit / Embro / Obras", pct: 10 },
  { id: "HEAVY", label: "Coiling / Assembler / Tape Edge / Lem", pct: 15 },
  { id: "LIGHT", label: "QC / Packing / Cutting", pct: 12 },
];

export const DEFAULT_SIZE_MULTIPLIERS = [
  { size: "200 x 090", m: 0.81 },
  { size: "200 x 100", m: 0.83 },
  { size: "200 x 120", m: 0.89 },
  { size: "190 x 140", m: 0.92 },
  { size: "200 x 140", m: 0.94 },
  { size: "200 x 160", m: 1.0 },
  { size: "200 x 180", m: 1.06 },
  { size: "200 x 200", m: 1.11 },
];

export const SIZES = DEFAULT_SIZE_MULTIPLIERS.map((s) => s.size);
export const DEFAULT_BASE_SIZE = "200 x 160";

export function avgOT(cycles) {
  const vals = (cycles || []).map(Number).filter((n) => n > 0);
  if (!vals.length) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export const basicTime = (ot, rating) => (ot || 0) * ((rating || 100) / 100);
export const calcSMV = (bt, allowance) => (bt || 0) * (1 + (allowance || 0) / 100);
export const outputPerHour = (s) => (s > 0 ? 60 / s : 0);
export const round3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export const sizeDigits = (size) => (size || "").replace(/\D/g, "");
export const resolveCode = (base, size, isMultisize) =>
  isMultisize ? `${base}${sizeDigits(size)}` : base;

export const calcMultiplier = (size, baseSize) => {
  if (!size || !baseSize) return 1;
  const sDigits = size.replace(/\D/g, "");
  const bDigits = baseSize.replace(/\D/g, "");
  if (sDigits.length !== 6 || bDigits.length !== 6) return 1;
  const sArea = parseInt(sDigits.slice(0, 3)) * parseInt(sDigits.slice(3, 6));
  const bArea = parseInt(bDigits.slice(0, 3)) * parseInt(bDigits.slice(3, 6));
  if (bArea === 0) return 1;
  return round3(sArea / bArea);
};

export const multiplierFor = (size, baseSize = DEFAULT_BASE_SIZE) => {
  const existing = DEFAULT_SIZE_MULTIPLIERS.find((s) => s.size === size);
  if (existing) return existing.m;
  return calcMultiplier(size, baseSize);
};

export const getSizeOptions = (sizeMasters, kategori) => {
  const profile = (sizeMasters || []).find((p) => p.kategori === kategori);
  if (!profile || !profile.sizes?.length) return [];
  return profile.sizes;
};

export const getBaseSize = (sizeMasters, kategori) => {
  const profile = (sizeMasters || []).find((p) => p.kategori === kategori);
  return profile?.baseSize || DEFAULT_BASE_SIZE;
};