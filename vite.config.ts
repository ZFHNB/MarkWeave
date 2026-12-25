import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";

function localWasmAssets(): Plugin {
  return {
    name: "local-wasm-assets",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        // ONNX dynamically imports its loader. Serve it without Vite's module rewriting.
        const match = request.url?.match(/^\/semantic-model\/ort\/(ort-wasm-simd-threaded\.(mjs|wasm))(?:\?|$)/);
        if (!match) return next();
        void readFile(join(server.config.publicDir, "semantic-model", "ort", match[1])).then((bytes) => {
          response.setHeader("Content-Type", match[2] === "mjs" ? "text/javascript" : "application/wasm");
          response.end(bytes);
        }, next);
      });
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: "onnxruntime-web/wasm" }] },
  optimizeDeps: {
    entries: ["index.html", "web/index.html"],
    exclude: ["@huggingface/transformers"],
  },
  server: {
    watch: {
      ignored: ["**/released/**", "**/.package-staging/**", "**/.deleted/**", "**/test-artifacts/**"],
    },
  },
  worker: { format: "es" },
  plugins: [tailwindcss(), localWasmAssets()],
});
