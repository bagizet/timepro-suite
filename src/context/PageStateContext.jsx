import { createContext, useContext, useState } from "react";

const Ctx = createContext(null);

export function PageStateProvider({ children }) {
  const [store, setStore] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem("pageState") || "{}"); } catch { return {}; }
  });
  const set = (key, val) => setStore((s) => {
    const n = { ...s, [key]: typeof val === "function" ? val(s[key]) : val };
    sessionStorage.setItem("pageState", JSON.stringify(n));
    return n;
  });
  return <Ctx.Provider value={{ store, set }}>{children}</Ctx.Provider>;
}

export function usePageState(key, initial) {
  const { store, set } = useContext(Ctx);
  const value = store[key] !== undefined ? store[key] : initial;
  return [value, (v) => set(key, v)];
}