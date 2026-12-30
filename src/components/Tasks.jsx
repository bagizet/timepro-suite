import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getAll } from "../services/db";

const backupAge = () => {
  const last = Number(localStorage.getItem("tp.lastBackup"));
  const days = last ? Math.floor((Date.now() - last) / 864e5) : 99;
  return days >= 7 ? days : 0; // 99 = belum pernah di perangkat ini
};

export default function Tasks() {
  const go = useNavigate();
  const [list, setList] = useState([]);
  useEffect(() => {
    Promise.all(["articles", "smv", "workcenters", "artRevisions"].map((c) => getAll(c).catch(() => []))).then(([a, s, w, r]) => {
      const ids = new Set(w.map((x) => x.id)), codes = {};
      a.forEach((x) => x.globalCode && (codes[x.globalCode] = (codes[x.globalCode] || 0) + 1));
      setList([
        ["Revisi menunggu persetujuan", r.filter((x) => x.status === "Draft").length, "/revisions"],
        ["Global code dobel", Object.values(codes).filter((n) => n > 1).length, "/master-data"],
        ["Baris SMV bernilai nol", s.filter((x) => !x.smv).length, "/data-quality"],
        ["Baris SMV tanpa work center", s.filter((x) => !ids.has(x.wcId)).length, "/data-quality"],
        ["Hari sejak backup terakhir", backupAge(), "/approvals"],
      ].filter(([, n]) => n > 0));
    });
  }, []);
  if (!list.length) return null;
  return <div className="tasks">{list.map(([t, n, to]) => <button key={t} onClick={() => go(to)}><b>{n.toLocaleString("id-ID")}</b>{t}</button>)}</div>;
}
