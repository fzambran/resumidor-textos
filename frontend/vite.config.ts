import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// En desarrollo, /api se redirige al backend FastAPI para evitar problemas de CORS.
export default defineConfig({
  // Ruta pública de la app. En local es "/"; el workflow de GitHub Pages la fija en
  // "/<repo>/" con BASE_PATH, porque Pages sirve el sitio en una subcarpeta.
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
