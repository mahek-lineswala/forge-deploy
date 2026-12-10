import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The dev server proxies /api to the backend, so the browser sees one origin:
// the refresh cookie (path /api/auth) and the backend's Origin check both just work.
// FRONTEND_URL in backend/.env must stay http://localhost:5173.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // Vendor code split out of the app chunk. The eager byte count is unchanged --
        // these are all things the entry imports anyway -- but now a change to our own
        // code invalidates ~75 kB instead of ~550 kB, which matters on a platform that
        // ships several times a day.
        //
        // Do NOT add a group for three/@react-three here. It looks tidy (the three.js
        // chunk is otherwise named after an arbitrary module inside it) and it is a
        // trap: the grouping drags Vite's module-preload helper into that chunk, the
        // entry then has to import it to get the helper, and 1 MB of renderer that
        // should be lazy becomes a <link rel="modulepreload"> on every page. Check
        // dist/index.html after touching any of this -- the preload list is the
        // eager set.
        advancedChunks: {
          groups: [
            { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|use-sync-external-store)[\\/]/ },
            { name: "router", test: /node_modules[\\/]@tanstack[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: false,
      },
    },
  },
});
