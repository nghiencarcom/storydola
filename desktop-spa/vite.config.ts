import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

export default defineConfig({
  root: __dirname,
  publicDir: path.join(repoRoot, "public"),
  define: {
    "process.env": JSON.stringify({}),
  },
  plugins: [react()],
  resolve: {
    alias: {
      "next/link": path.join(__dirname, "shims", "next-link.tsx"),
      "next/navigation": path.join(__dirname, "shims", "next-navigation.ts"),
      "@": repoRoot,
    },
  },
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3012",
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: path.join(__dirname, "dist"),
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1200,
  },
});
