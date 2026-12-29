const KEY = "tp.settings";
export const DEFAULTS = { theme: "hijau", size: "normal", anim: true, clock: "24", idle: 30 };
export const loadSettings = () => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; }
};
export const applySettings = (s) => {
  const d = document.documentElement;
  d.dataset.theme = s.theme;
  d.dataset.anim = s.anim ? "on" : "off";
  d.style.fontSize = { kecil: "14px", normal: "16px", besar: "18px" }[s.size];
};
export const saveSettings = (s) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* penyimpanan penuh/diblokir */ }
  applySettings(s);
};
