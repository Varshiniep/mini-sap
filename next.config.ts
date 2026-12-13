import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Every portal page reads the login session and live data, so navigations are meant to wait
    // for the server. Only check routes that ask for it with `export const instant = true`.
    instantInsights: { validationLevel: "manual-warning" },
    // Production plan Excel uploads (a month of plan lines is a few hundred KB).
    serverActions: { bodySizeLimit: "12mb" },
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
