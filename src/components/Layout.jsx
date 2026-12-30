import Tasks from "./Tasks";
import ErrorBoundary from "./ErrorBoundary";
import Clock from "./Clock";
import Settings from "./Settings";
import { loadSettings, saveSettings } from "../utils/settings";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Suspense, useEffect, useState, useMemo } from "react";
import { getAll } from "../services/db";
import { usePageState } from "../context/PageStateContext";

const MENU = [
  { to: "/", label: "Dashboard", roles: ["admin", "ie", "accounting", "viewer", "ppc", "production"] },
  { to: "/yamazumi", label: "Yamazumi Chart", roles: ["admin", "ie", "accounting", "viewer", "ppc", "production"] },
  { to: "/smv", label: "SMV Database", roles: ["admin", "ie"] },
  { to: "/stopwatch", label: "Stopwatch Mobile", roles: ["admin", "ie"] },
  { to: "/master-data", label: "Master Data", roles: ["admin", "ie"] },
  { to: "/import", label: "Import CSV", roles: ["admin", "ie"] },
  { to: "/report", label: "Report & PDF", roles: ["admin", "ie", "accounting", "production"] },
  { to: "/grid-input", label: "Input SMV Grid", roles: ["admin", "ie"] },
  { to: "/production-config", label: "Shift & Kapasitas", roles: ["admin", "ie"] },
  { to: "/data-quality", label: "Kualitas Data", roles: ["admin", "ie"] },
  { to: "/revisions", label: "Revisi & Riwayat", roles: ["admin", "ie"] },
  { to: "/project-planning", label: "Project Planning", roles: ["admin", "ie", "ppc", "production"] },
  { to: "/efficiency", label: "Produktivitas & PPH", roles: ["admin", "ie", "production"] },
  { to: "/plan-validator", label: "Plan Validator", roles: ["admin", "ie", "ppc", "production"] },
  { to: "/bom-hpp", label: "BOM & HPP", roles: ["admin", "ie", "accounting"] },
  { to: "/approvals", label: "Approvals", roles: ["admin"] },
];

const highlightMatch = (text, query) => {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <span className="bg-amber-200 text-amber-900 font-bold rounded px-0.5">{text.slice(idx, idx + query.length)}</span>
      {text.slice(idx + query.length)}
    </>
  );
};

const ICONS = {
  "/": "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", "/grid-input": "M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18", "/production-config": "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5h4",
  "/data-quality": "M9 12l2 2 4-4M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
  "/revisions": "M3 12a9 9 0 109-9 9 9 0 00-7 3M5 2v5h5M12 8v5l3 2",
  "/report": "M6 2h9l5 5v15H6zM9 13h8M9 17h8",
  "/smv": "M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6", "/stopwatch": "M12 6a8 8 0 100 16 8 8 0 000-16zM12 10v4M9 2h6",
  "/yamazumi": "M4 21V11M10 21V4M16 21v-7M22 21H2", "/bom-hpp": "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
  "/project-planning": "M4 5h16v16H4zM4 10h16M8 3v4M16 3v4", "/plan-validator": "M4 12l5 5L20 6",
  "/efficiency": "M3 17l6-6 4 4 8-9M15 6h6v6", "/master-data": "M4 6h16M4 12h16M4 18h16",
  "/import": "M12 3v12M7 10l5 5 5-5M4 21h16", "/approvals": "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
};
const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const items = MENU.filter((m) => m.roles.includes(user.role));
  const isAdmin = user?.role === "admin";
  const canEditSizes = isAdmin || user?.role === "ie";
  const [dashTab, setDashTab] = usePageState("dash.tab", "ringkasan");
  const [smvTab, setSmvTab] = usePageState("smv.tab", "input");
  const [mdTab, setMdTab] = usePageState("md.tab", "articles");
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    if (user.role === "admin") {
      getAll("users").then((users) =>
        setPendingCount(users.filter((u) => !u.role || u.role === "pending").length)
      );
    }
  }, [user.role]);

  const [articles, setArticles] = useState([]);
  const [q, setQ] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [, setKat] = usePageState("smv.kat", "");
  const [, setJenis] = usePageState("smv.jenis", "");
  const [, setBrand] = usePageState("smv.brand", "");
  const [, setArtikel] = usePageState("smv.artikel", "");

  useEffect(() => {
    getAll("articles").then((data) =>
      setArticles([...data].sort((a, b) => (a.namaArtikel || "").localeCompare(b.namaArtikel || "", "id-ID")))
    );
  }, []);

  useEffect(() => {
    const handleKey = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setShowSearch(true); } };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const results = useMemo(() => {
    if (!q) return articles.slice(0, 8);
    const query = q.toLowerCase().trim();
    if (!query) return articles.slice(0, 8);
    const starts = articles.filter((a) => (a.namaArtikel || "").toLowerCase().startsWith(query));
    const includes = articles.filter((a) =>
      !(a.namaArtikel || "").toLowerCase().startsWith(query) &&
      (a.namaArtikel || "").toLowerCase().includes(query)
    );
    const combined = [...starts, ...includes];
    if (combined.length === 0 && query[0]) {
      return articles.filter((a) => (a.namaArtikel || "").toLowerCase().startsWith(query[0])).slice(0, 8);
    }
    return combined.slice(0, 8);
  }, [q, articles]);

  const goTo = (a) => {
    setKat(a.kategori); setJenis(a.jenisProduk); setBrand(a.brand); setArtikel(a.namaArtikel);
    setShowSearch(false); setQ("");
    navigate("/smv");
  };

  const HEADERS = {
    "/": {
      title: "Dashboard Executive",
      tabs: [
        { id: "ringkasan", label: "Ringkasan", active: dashTab === "ringkasan", onClick: () => setDashTab("ringkasan") },
      ],
    },
    "/smv": {
      title: "SMV Database",
      tabs: [
        { id: "input", label: "Input", active: smvTab === "input", onClick: () => setSmvTab("input") },
        { id: "proses", label: "Detail Proses", active: smvTab === "proses", onClick: () => setSmvTab("proses") },
        { id: "wasit", label: "Audit Kode BOM", active: smvTab === "wasit", onClick: () => setSmvTab("wasit") },
      ],
    },
    "/master-data": {
      title: "Master Data",
      tabs: [
        { id: "articles", label: "Articles", active: mdTab === "articles" || (mdTab === "pics" && !isAdmin), onClick: () => setMdTab("articles") },
        ...(isAdmin ? [{ id: "pics", label: "PIC Management", active: mdTab === "pics", onClick: () => setMdTab("pics") }] : []),
        { id: "wcs", label: "Work Centers", active: mdTab === "wcs", onClick: () => setMdTab("wcs") },
        { id: "lines", label: "Line Production", active: mdTab === "lines", onClick: () => setMdTab("lines") },
        ...(canEditSizes ? [{ id: "sizes", label: "Size Master", active: mdTab === "sizes", onClick: () => setMdTab("sizes") }] : []),
      ],
    },
    "/bom-hpp": { title: "BOM & HPP (Labor per Work Center)", tabs: [] },
    "/yamazumi": { title: "Yamazumi Chart & Line Balancing", tabs: [] },
    "/report": { title: "Report & PDF", tabs: [] },
    "/project-planning": { title: "Project Planning", tabs: [] },
    "/efficiency": { title: "Produktivitas & PPH (Equivalent Units)", tabs: [] },
    "/plan-validator": { title: "Plan Validator", tabs: [] },
    "/approvals": { title: "Approvals", tabs: [] },
  };

  const [prefs, setPrefs] = useState(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const updatePrefs = (v) => { saveSettings(v); setPrefs(v); };
  const header = HEADERS[location.pathname];

  const GROUPS = [
    ["Ringkasan", ["/", "/report", "/revisions"]],
    ["Engineering", ["/grid-input", "/smv", "/stopwatch", "/yamazumi", "/bom-hpp"]],
    ["Perencanaan & Produksi", ["/project-planning", "/plan-validator", "/efficiency"]],
    ["Administrasi", ["/master-data", "/data-quality", "/production-config", "/import", "/approvals"]],
  ];
  return (
    <div className="app">
      <input id="nav" type="checkbox" hidden />
      <label htmlFor="nav" className="burger">Menu</label>
      <aside className="side">
        <div className="brand"><img src="/logo.png" alt="Royal Corp" /><img src="/timepro.svg" alt="TIMEPRO" /><div><b>TIMEPRO Suite</b><small>Royal Corp</small></div></div>
        <button className="side-search" onClick={() => setShowSearch(true)}>Cari artikel<kbd>Ctrl K</kbd></button>
        <nav>
          {GROUPS.map(([title, paths]) => {
            const list = paths.map((p) => items.find((m) => m.to === p)).filter(Boolean);
            return list.length > 0 && (
              <section key={title}>
                <h6>{title}</h6>
                {list.map((m) => (
                  <button key={m.to} className={location.pathname === m.to ? "on" : ""}
                    onClick={() => { navigate(m.to); document.getElementById("nav").checked = false; }}>
                    <span><Icon d={ICONS[m.to]} />{m.label}</span>
                    {m.to === "/approvals" && pendingCount > 0 && <em>{pendingCount}</em>}
                  </button>
                ))}
              </section>
            );
          })}
        </nav>
        <div className="me">
          <button onClick={() => { logout(); navigate("/login"); }}>Keluar</button>
        </div>
      </aside>
      <main className="main">
        <header className="top">
          <div className="title">
            <h2>{header?.title || items.find((m) => m.to === location.pathname)?.label}</h2>
            <div>{header?.tabs.map((t) => <button key={t.id} className={t.active ? "on" : ""} onClick={t.onClick}>{t.label}</button>)}</div>
          </div>
          <Clock format={prefs.clock} />
          <div className="who"><b>{user.name}</b><em>{user.role}</em></div>
          <button className="gear" onClick={() => setShowSettings(true)}>⚙ Pengaturan</button>
        </header>
        <div className="content"><ErrorBoundary key={location.pathname}>{location.pathname === "/" && ["admin", "ie"].includes(user.role) && <Tasks />}<Suspense fallback={<p>Memuat…</p>}><Outlet /></Suspense></ErrorBoundary></div>
      </main>
      {showSettings && <Settings value={prefs} onChange={updatePrefs} onClose={() => setShowSettings(false)} />}
      {showSearch && (
        <div className="overlay" onClick={() => setShowSearch(false)}>
          <div className="palette" onClick={(e) => e.stopPropagation()}>
            <input autoFocus placeholder="Ketik nama artikel…" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && results.length) goTo(results[0]); if (e.key === "Escape") setShowSearch(false); }} />
            {results.map((a) => (
              <button key={a.id} onClick={() => goTo(a)}>{highlightMatch(a.namaArtikel || "", q)}<small>{a.brand} · {a.globalCode}</small></button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
