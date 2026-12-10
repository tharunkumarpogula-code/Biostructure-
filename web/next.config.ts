import type { NextConfig } from "next";

const PYMOL_URL = (process.env.PYMOL_URL ?? "http://127.0.0.1:8765").replace(/\/$/, "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: false,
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
