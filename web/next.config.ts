import type { NextConfig } from "next";

const normalizeUrl = (value: string) => {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "http://127.0.0.1:8765";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

const PYMOL_URL = normalizeUrl(process.env.PYMOL_URL ?? "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: false,
  // node-llama-cpp ships native binaries; leave it to Node's require instead of
  // bundling it into the server output.
  serverExternalPackages: ["node-llama-cpp"],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      {
        source: "/renders/:path*",
        destination: `${PYMOL_URL}/renders/:path*`,
      },
    ];
  },
};

export default nextConfig;
