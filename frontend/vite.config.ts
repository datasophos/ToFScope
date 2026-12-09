import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import istanbul from "vite-plugin-istanbul";
export default defineConfig({
  plugins: [
    react(),
    ...(process.env.TOFSCOPE_COVERAGE === "1"
      ? [istanbul({ include: "src/**/*", exclude: ["src/**/*.test.ts", "src/api/generated.ts"], extension: [".ts", ".tsx"], requireEnv: false })]
      : []),
  ],
  server: {
    port: 18763,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:18764", changeOrigin: false },
      "/healthz": "http://127.0.0.1:18764",
    },
  },
  build: { chunkSizeWarningLimit: 1600 },
});
