import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Phones open /add over the WiFi IP (QR code). The dev server blocks its own scripts for non-localhost
  // origins unless they're listed here: home WiFi, office/venue WiFi, iPhone + Android hotspots.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
  // local embedding model (native onnxruntime): load from node_modules at runtime, don't bundle
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
