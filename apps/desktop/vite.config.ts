import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createReadStream, existsSync, statSync } from "fs";
import { extname, resolve } from "path";

const TUTORIAL_MEDIA_DIR = resolve(__dirname, "../../docs/tutorial/media");
const DEMO_VIDEO_FILE = resolve(__dirname, "../../target/tutorial-demo-video.mp4");

function tutorialDevMediaPlugin(): Plugin {
  return {
    name: "canto-tutorial-dev-media",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || "").split("?")[0];
        if (urlPath === "/__tutorial_demo_video.mp4") {
          if (existsSync(DEMO_VIDEO_FILE)) {
            const stat = statSync(DEMO_VIDEO_FILE);
            res.setHeader("Content-Type", "video/mp4");
            res.setHeader("Content-Length", String(stat.size));
            res.setHeader("Accept-Ranges", "bytes");
            createReadStream(DEMO_VIDEO_FILE).pipe(res);
            return;
          }
          res.statusCode = 404;
          res.end();
          return;
        }
        if (urlPath.startsWith("/__tutorial_media/")) {
          const name = urlPath.slice("/__tutorial_media/".length);
          if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) {
            res.statusCode = 400;
            res.end();
            return;
          }
          const filePath = resolve(TUTORIAL_MEDIA_DIR, name);
          if (existsSync(filePath)) {
            const ext = extname(filePath).toLowerCase();
            const mime =
              ext === ".mp4"
                ? "video/mp4"
                : ext === ".webp"
                ? "image/webp"
                : ext === ".png"
                ? "image/png"
                : ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : "application/octet-stream";
            const stat = statSync(filePath);
            const total = stat.size;
            const range = req.headers.range;
            res.setHeader("Content-Type", mime);
            res.setHeader("Accept-Ranges", "bytes");
            res.setHeader("Cache-Control", "no-cache");
            if (range && ext === ".mp4") {
              const m = /bytes=(\d*)-(\d*)/.exec(range);
              const start = m && m[1] ? Math.min(total - 1, Number(m[1])) : 0;
              const end = m && m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
              res.statusCode = 206;
              res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
              res.setHeader("Content-Length", String(end - start + 1));
              createReadStream(filePath, { start, end }).pipe(res);
              return;
            }
            res.setHeader("Content-Length", String(total));
            createReadStream(filePath).pipe(res);
            return;
          }
          res.statusCode = 404;
          res.end();
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), tutorialDevMediaPlugin()],
  clearScreen: false,
  resolve: {
    alias: {
      "react-i18next": resolve(__dirname, "src/folia-effect/shims/i18nShim.ts"),
      "@/mods/folium/registries/tunings": resolve(
        __dirname,
        "src/folia-effect/vendor/mods/folium/registries/tunings.tsx",
      ),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:29580",
      "/proxy": "http://127.0.0.1:29580",
      "/effects": "http://127.0.0.1:29580",
      "/connect": "http://127.0.0.1:29580",
      "/remote-manifest.json": "http://127.0.0.1:29580",
      "/ws": {
        target: "ws://127.0.0.1:29580",
        ws: true,
      },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        overlay: resolve(__dirname, "overlay.html"),
        desktopLyrics: resolve(__dirname, "desktop-lyrics.html"),
        desktopDanmaku: resolve(__dirname, "desktop-danmaku.html"),
        effect: resolve(__dirname, "effect.html"),
        remote: resolve(__dirname, "remote.html"),
      },
      output: {
        manualChunks(id) {
          // Keep Vite's tiny dynamic-import preload helper out of vendor-pixi / vendor-three
          // so lightweight entries (index/remote/desktop-lyrics/overlay) never statically
          // pull heavy WebGL chunks just to reuse `__vitePreload`.
          if (id.includes("vite/preload-helper")) {
            return "vite-preload";
          }
          if (id.includes("/src/utils/runtimeEnv") || id.includes("\\src\\utils\\runtimeEnv")) {
            return "runtime-env";
          }
          if (id.includes("node_modules/@tauri-apps/api/")) {
            return "tauri-api";
          }
          // Keep Tauri desktop IPC bridge separated from lightweight utilities like coverColor
          // so remote.html, overlay.html, and desktop-lyrics.html never pull unused desktop bridge code.
          if (id.includes("/src/api/bridge.") || id.includes("\\src\\api\\bridge.")) {
            return "desktop-bridge";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "vendor-react";
          }
          if (id.includes("node_modules/pixi.js")) return "vendor-pixi";
          if (
            id.includes("node_modules/three") ||
            id.includes("node_modules/@react-three/") ||
            id.includes("react-reconciler")
          ) {
            return "vendor-three";
          }
          if (id.includes("node_modules/@paper-design/")) return "vendor-shaders";
          if (id.includes("node_modules/framer-motion") || id.includes("node_modules/motion-")) {
            return "vendor-motion";
          }
          return undefined;
        },
      },
    },
  },
});
