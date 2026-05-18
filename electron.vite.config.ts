import { defineConfig } from "electron-vite";
import { resolve } from "node:path";

export default defineConfig({
  main: {
    build: {
      lib: {
        entry: resolve(__dirname, "electron/main.ts")
      },
      rollupOptions: {
        external: ["better-sqlite3"]
      },
      outDir: "dist-electron/main"
    }
  },
  preload: {
    build: {
      lib: {
        entry: resolve(__dirname, "electron/preload.ts")
      },
      emptyOutDir: false,
      outDir: "dist-electron/preload"
    }
  },
  renderer: {
    root: ".",
    build: {
      rollupOptions: {
        input: resolve(__dirname, "index.html")
      },
      outDir: "dist"
    }
  }
});
