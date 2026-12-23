import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "DATAOCEAN_PORT");
  const port = Number(env.DATAOCEAN_PORT) || 8080;
  return {
    plugins: [react()],
    // Use fresh URLs for browsers that already cached HTML under /assets/*.js.
    build: { assetsDir: "assets/ui" },
    server: {
      port: 5173,
      fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.dataocean/**"] },
      proxy: { "/api": "http://127.0.0.1:" + port },
    },
  };
});
