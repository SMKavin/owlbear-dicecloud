import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// BASE_PATH lets the extension live in a sub folder, e.g. GitHub Pages
// (https://you.github.io/owlbear-dicecloud/ -> BASE_PATH=/owlbear-dicecloud/).
const base = process.env.BASE_PATH || "/";

export default defineConfig({
  base,
  plugins: [react()],
  build: {
    target: "es2020",
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        background: resolve(__dirname, "background.html"),
      },
    },
  },
  server: {
    cors: true,
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
