import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// BASE_PATH lets the extension live in a sub folder, e.g. GitHub Pages
// (https://you.github.io/owlbear-dicecloud/ -> BASE_PATH=/owlbear-dicecloud/).
const base = process.env.BASE_PATH || "/";

/** When what's built last changed, in seconds: tells a version from an older one (see src/obr/version.ts). */
function builtFrom(): number {
  try {
    const at = execFileSync("git", ["log", "-1", "--format=%ct", "--", "src", "public", "index.html", "background.html", "package-lock.json", "vite.config.ts"], { cwd: __dirname, encoding: "utf8" });
    if (Number(at) > 0) return Number(at);
  } catch {
    /* no git, or not from a checkout */
  }
  return Math.floor(Date.now() / 1000);
}

export default defineConfig({
  base,
  define: { __BUILD__: JSON.stringify(builtFrom()) },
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
    // The build machine is slower than most
    testTimeout: 20_000,
  },
});
