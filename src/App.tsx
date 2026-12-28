import { lazy, Suspense } from "react";
import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import ErrorBoundary from "./components/ErrorBoundary";
import HomePage from "./pages/HomePage";
import { t, useLang } from "./lib/i18n";
import { useCloud } from "./lib/cloud";
import DeviceBlocked from "./components/DeviceBlocked";
import ConfirmHost from "./components/ConfirmDialog";
import AdminOnly from "./components/AdminOnly";
import LoginPage from "./pages/LoginPage";
import AppLogo from "./components/AppLogo";

const ScanPage = lazy(() => import("./pages/ScanPage"));
const UploadPage = lazy(() => import("./pages/UploadPage"));
const DocsPage = lazy(() => import("./pages/DocsPage"));
const DocDetailPage = lazy(() => import("./pages/DocDetailPage"));
const CatalogPage = lazy(() => import("./pages/CatalogPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage"));
const MySuppliersPage = lazy(() => import("./pages/MySuppliersPage"));
const SupplierPage = lazy(() => import("./pages/SupplierPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const PhotoPage = lazy(() => import("./pages/PhotoPage"));
const CheaperPage = lazy(() => import("./pages/CheaperPage"));

/** Al cambiar de pantalla se vuelve arriba (si no, el albarán se abría a mitad de la lista de la pantalla anterior). */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export default function App() {
  useLang(); // volver a pintar al cambiar de idioma
  const { session, device, loaded } = useCloud();
  const { pathname } = useLocation();
  // Arranque: se mira si hay una sesión guardada (sin parpadear el inicio de sesión)
  if (!loaded)
    return (
      <div className="grid min-h-dvh place-content-center gap-4 text-center text-xl font-semibold text-slate-600">
        <AppLogo />
        {t("Cargando…")}
      </div>
    );
  // Lo primero es iniciar sesión: sin sesión no se puede usar ninguna otra pantalla
  if (!session) return <LoginPage />;
  if (session && device.status === "bloqueado")
    return (
      <Layout>
        <DeviceBlocked />
      </Layout>
    );
  return (
    <Layout>
      <ConfirmHost />
      <ScrollToTop />
      <ErrorBoundary screen={pathname}>
      <Suspense fallback={<div className="p-8 text-center text-slate-600">…</div>}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/escanear" element={<ScanPage />} />
          <Route path="/subir" element={<UploadPage />} />
          <Route path="/fotos" element={<PhotoPage />} />
          <Route path="/albaranes" element={<DocsPage />} />
          <Route path="/albaranes/:id" element={<DocDetailPage />} />
          <Route path="/productos" element={<CatalogPage />} />
          <Route path="/mis-proveedores" element={<MySuppliersPage />} />
          <Route path="/proveedores" element={<AdminOnly><SuppliersPage /></AdminOnly>} />
          <Route path="/proveedores/:id" element={<AdminOnly><SupplierPage /></AdminOnly>} />
          <Route path="/mas-barato" element={<CheaperPage />} />
          <Route path="/ajustes" element={<SettingsPage />} />
          <Route path="/admin" element={<AdminOnly><AdminPage /></AdminOnly>} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}
