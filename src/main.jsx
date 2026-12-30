import "./utils/install";
import ErrorBoundary from "./components/ErrorBoundary";
import { applySettings, loadSettings } from "./utils/settings";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

// Bersihkan service worker lama (penyebab versi usang setelah deploy)
navigator.serviceWorker?.getRegistrations().then((list) => list.forEach((r) => r.unregister()));

applySettings(loadSettings());
window.addEventListener("unhandledrejection", (e) => { e.preventDefault(); alert(e.reason?.message || "Proses gagal."); });
createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>
);