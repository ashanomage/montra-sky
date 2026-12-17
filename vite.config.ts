import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev proxy: set SKY_MIRROR to a running Sky host, otherwise use a local server on 8794.
const VPS = process.env.SKY_MIRROR ?? "http://127.0.0.1:8794";
export default defineConfig({
  plugins: [react()],
  build: { target: "es2022", chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
  server: { proxy: { "/data": { target: VPS, changeOrigin: true }, "/api/img": { target: VPS, changeOrigin: true } } },
});
