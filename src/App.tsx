import { lazy, Suspense } from "react";
import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import ErrorBoundary from "./components/ErrorBoundary";
import HomePage from "./pages/HomePage";
import { useLang } from "./lib/i18n";
import { useCloud } from "./lib/cloud";
import DeviceBlocked from "./components/DeviceBlocked";

const ScanPage = lazy(() => import("./pages/ScanPage"));
const UploadPage = lazy(() => import("./pages/UploadPage"));
const DocsPage = lazy(() => import("./pages/DocsPage"));
const DocDetailPage = lazy(() => import("./pages/DocDetailPage"));
const CatalogPage = lazy(() => import("./pages/CatalogPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage"));
const SupplierPage = lazy(() => import("./pages/SupplierPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const PhotoPage = lazy(() => import("./pages/PhotoPage"));

/** Al cambiar de pantalla se vuelve arriba (si no, el albarán se abría a mitad de la lista de la pantalla anterior). */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => window.scrollTo(0, 0), [pathname]);
  return null;
}

export default function App() {
  useLang(); // volver a pintar al cambiar de idioma
  const { session, device } = useCloud();
  if (session && device.status === "bloqueado")
    return (
      <Layout>
        <DeviceBlocked />
      </Layout>
    );
  return (
    <Layout>
      <ScrollToTop />
      <ErrorBoundary>
      <Suspense fallback={<div className="p-8 text-center text-slate-500">…</div>}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/escanear" element={<ScanPage />} />
          <Route path="/subir" element={<UploadPage />} />
          <Route path="/fotos" element={<PhotoPage />} />
          <Route path="/albaranes" element={<DocsPage />} />
          <Route path="/albaranes/:id" element={<DocDetailPage />} />
          <Route path="/productos" element={<CatalogPage />} />
          <Route path="/proveedores" element={<SuppliersPage />} />
          <Route path="/proveedores/:id" element={<SupplierPage />} />
          <Route path="/ajustes" element={<SettingsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}
