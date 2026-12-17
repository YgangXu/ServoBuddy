import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

/** Build the React workbench into src/web/dist for the Python static server. */
export default defineConfig({
  plugins: [react()],
  root: path.resolve(__dirname, "src/web/app"),
  base: "/workbench/",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/web"),
    },
  },
  build: {
    outDir: path.resolve(__dirname, "src/web/dist"),
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
    },
  },
  preview: {
    allowedHosts: ["localtest.me"],
  },
});
