import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// vaultsqware is read from the vaultwares-themes checkout beside this repo (VWSQ_DIR overrides it)
const VWSQ = process.env.VWSQ_DIR ?? resolve(__dirname, "..", "..", "vaultwares-themes", "vaultsqware");

export default defineConfig({
  root: __dirname,
  base: "./",
  plugins: [react()],
  // the kit's React wrappers import "react" from outside this repo: resolve it (once) from here
  resolve: { alias: { "@vwsq": VWSQ }, dedupe: ["react", "react-dom"] },
  server: { port: 5199, strictPort: true, host: "127.0.0.1", fs: { allow: [__dirname, VWSQ] } },
  build: { outDir: resolve(__dirname, "..", "dist", "ui"), emptyOutDir: true },
});
