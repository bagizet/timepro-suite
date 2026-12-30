import { lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { PageStateProvider } from "./context/PageStateContext";
import Layout from "./components/Layout";
import Login from "./pages/Login";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Yamazumi = lazy(() => import("./pages/Yamazumi"));
const SmvDatabase = lazy(() => import("./pages/SmvDatabase"));
const Stopwatch = lazy(() => import("./pages/Stopwatch"));
const MasterData = lazy(() => import("./pages/MasterData"));
const ImportPage = lazy(() => import("./pages/ImportPage"));
const BomHpp = lazy(() => import("./pages/BomHpp"));
const Approvals = lazy(() => import("./pages/Approvals"));
const Report = lazy(() => import("./pages/Report"));
const Efficiency = lazy(() => import("./pages/Efficiency"));
const PlanValidator = lazy(() => import("./pages/PlanValidator"));
const ProjectPlanning = lazy(() => import("./pages/ProjectPlanning"));
const Revisions = lazy(() => import("./pages/Revisions"));
const GridInput = lazy(() => import("./pages/GridInput"));
const ProductionConfig = lazy(() => import("./pages/ProductionConfig"));
const DataQuality = lazy(() => import("./pages/DataQuality"));
function WaitScreen({ icon, title, desc }) {
  const { logout } = useAuth();
  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center">
      <div className="bg-white rounded-xl p-8 w-96 text-center">
        <div className="text-4xl mb-2">{icon}</div>
        <h2 className="text-lg font-bold text-slate-800 mb-1">{title}</h2>
        <p className="text-sm text-slate-500 mb-4">{desc}</p>
        <button onClick={logout} className="w-full bg-slate-800 text-white rounded py-2">Logout</button>
      </div>
    </div>
  );
}

function Guard({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return <WaitScreen icon="⏳" title="Memuat..." desc="Sedang memeriksa akses Anda." />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "pending") return <WaitScreen icon="" title="Akun Menunggu Persetujuan" desc="Admin belum mengaktifkan akun Anda." />;
  if (user.role === "blocked") return <WaitScreen icon="" title="Akun Diblokir" desc="Hubungi admin." />;
  if (roles && !roles.includes(user.role)) return <WaitScreen icon="🚫" title="Akses Ditolak" desc={`Role "${user.role}" tidak memiliki akses ke halaman ini.`} />;
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <PageStateProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Guard><Layout /></Guard>}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/yamazumi" element={<Yamazumi />} />
              <Route path="/smv" element={<Guard roles={["admin", "ie"]}><SmvDatabase /></Guard>} />
              <Route path="/stopwatch" element={<Guard roles={["admin", "ie"]}><Stopwatch /></Guard>} />
              <Route path="/master-data" element={<Guard roles={["admin", "ie"]}><MasterData /></Guard>} />
              <Route path="/import" element={<Guard roles={["admin", "ie"]}><ImportPage /></Guard>} />
              <Route path="grid-input" element={<Guard roles={["admin", "ie"]}><GridInput /></Guard>} />
              <Route path="production-config" element={<Guard roles={["admin", "ie"]}><ProductionConfig /></Guard>} />
              <Route path="data-quality" element={<Guard roles={["admin", "ie"]}><DataQuality /></Guard>} />
              <Route path="revisions" element={<Guard roles={["admin", "ie"]}><Revisions /></Guard>} />
              <Route path="/report" element={<Guard roles={["admin", "ie", "accounting", "production"]}><Report /></Guard>} />
              <Route path="/efficiency" element={<Guard roles={["admin", "ie", "production"]}><Efficiency /></Guard>} />
              <Route path="/plan-validator" element={<Guard roles={["admin", "ie", "ppc", "production"]}><PlanValidator /></Guard>} />
              <Route path="/bom-hpp" element={<Guard roles={["admin", "ie", "accounting"]}><BomHpp /></Guard>} />
              <Route path="/approvals" element={<Guard roles={["admin"]}><Approvals /></Guard>} />
              <Route path="/project-planning" element={<Guard roles={["admin", "ie", "ppc", "production"]}><ProjectPlanning /></Guard>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </PageStateProvider>
    </AuthProvider>
  );
}