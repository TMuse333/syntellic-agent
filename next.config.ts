import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The visitor script on client sites: a fix reaches them within minutes, and
  // the older copy is used meanwhile, so a page never waits for it.
  async headers() {
    return [{ source: "/w.js", headers: [{ key: "Cache-Control", value: "public, max-age=600, stale-while-revalidate=86400" }] }];
  },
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
