import { defineConfig } from "vite";
import prefresh from "@prefresh/vite";

export default defineConfig({
  plugins: [prefresh()],
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: { sourcemap: true },
  // Run the gateway (see process-compose.yml) for online play under `vite`.
  server: { proxy: { "/api": "http://127.0.0.1:4280" } },
  resolve: {
    alias: [
      { find: "react", replacement: "preact/compat" },
      { find: "react-dom/test-utils", replacement: "preact/test-utils" },
      { find: "react-dom", replacement: "preact/compat" },
      { find: "react/jsx-runtime", replacement: "preact/jsx-runtime" },
    ],
  },
});
