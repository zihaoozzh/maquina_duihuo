import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// En GitHub Pages la app vive en /maquina_duihuo/
const base = process.env.BASE_PATH ?? "/maquina_duihuo/";

export default defineConfig({
  base,
  // Fecha de esta versión (hora de España): se ve en Ajustes para saber si el móvil está al día
  define: {
    __VERSION_APP__: JSON.stringify(
      new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "对货 · 送货单",
        short_name: "对货",
        description: "上传送货单，扫条码查看进货价和数量。",
        lang: "zh-CN",
        display: "standalone",
        orientation: "portrait",
        background_color: "#f5f7fb",
        theme_color: "#ffffff",
        start_url: base,
        scope: base,
        // Android: la app sale en el menú «Compartir» / «Abrir con» de otras apps (Weixin, Archivos…)
        // y recibe el archivo (ver public/share-target.js). En iPhone Apple no lo permite.
        share_target: {
          action: `${base}compartir`,
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            files: [
              {
                name: "file",
                accept: [
                  "application/pdf",
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                  "application/vnd.ms-excel",
                  "application/vnd.oasis.opendocument.spreadsheet",
                  "text/csv",
                  "text/comma-separated-values",
                  "application/octet-stream", // Weixin a veces no dice qué tipo de archivo es
                  "image/*",
                  ".pdf",
                  ".xlsx",
                  ".xls",
                  ".ods",
                  ".csv",
                ],
              },
            ],
          },
        },
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // «Compartir → 对货» desde otras apps (Android): ver public/share-target.js
        importScripts: ["share-target.js"],
        globPatterns: ["**/*.{js,css,html,svg,png,mjs,wasm}"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
