import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Skills and the spend log are read from disk by API routes.
  outputFileTracingIncludes: { "/api/**": ["./skills/**/*"] },
  serverExternalPackages: ["gray-matter"],
  turbopack: {
    // transformers.js ships Node-only backends; the browser build never needs them.
    resolveAlias: {
      sharp: { browser: "./lib/empty.ts" },
      "onnxruntime-node": { browser: "./lib/empty.ts" },
    },
  },
  async headers() {
    return [
      {
        source: "/ffmpeg/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
