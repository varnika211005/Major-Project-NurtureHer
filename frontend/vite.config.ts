import { createHash } from "node:crypto";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

/**
 * Emits `/sw-precache.js` into the build output with a versioned list of every
 * static asset produced by the build. The hand-written service worker
 * (`public/sw.js`) imports this file so it can cache the app shell without a
 * runtime dependency on a workbox package.
 */
function nurtureherPwaPrecache(): Plugin {
  return {
    name: "nurtureher-pwa-precache",
    apply: "build",
    generateBundle(_options, bundle) {
      const version = process.env.VITE_BUILD_VERSION || Date.now().toString(36);
      const assets = Object.keys(bundle).map((file) => `/${file.replace(/\\/g, "/")}`);
      const precache = Array.from(new Set(["/", "/index.html", "/manifest.webmanifest", ...assets]));
      const contents = [
        `self.__NH_BUILD_VERSION__ = ${JSON.stringify(version)};`,
        `self.__NH_PRECACHE__ = ${JSON.stringify(precache)};`,
        "",
      ].join("\n");
      this.emitFile({ type: "asset", fileName: "sw-precache.js", source: contents });
    },
  };
}

/**
 * Production builds only: adds a Content-Security-Policy <meta> to index.html.
 * The API origin comes from VITE_API_BASE_URL, and each inline <script> (the
 * pre-paint theme snippet) is allowed by its SHA-256 hash, so no 'unsafe-inline'
 * is needed for scripts. Inline styles stay allowed because React style props
 * need them. frame-ancestors cannot be set from a <meta>; vercel.json sends it.
 * Dev builds (`npm run dev`) are untouched.
 */
function nurtureherCsp(apiBaseUrl: string | undefined): Plugin {
  let apiOrigin = "";
  try {
    apiOrigin = apiBaseUrl ? new URL(apiBaseUrl).origin : "";
  } catch {
    apiOrigin = "";
  }
  return {
    name: "nurtureher-csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const hashes = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
          .map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(" ")}`.trim(),
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com data:",
          "img-src 'self' data: blob: https:",
          "media-src 'self' blob:",
          `connect-src 'self' ${apiOrigin}`.trim(),
          "worker-src 'self'",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join("; ");
        return html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), nurtureherPwaPrecache(), nurtureherCsp(loadEnv(mode, process.cwd(), "VITE_").VITE_API_BASE_URL)],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
