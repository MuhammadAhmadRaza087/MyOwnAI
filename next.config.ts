import type { NextConfig } from "next";

const config: NextConfig = {
  // Only the Docker image needs the self-contained copy. Building it here would also copy data/ and its models.
  output: process.env.STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: import.meta.dirname,
  // The Oracle driver loads its parts by name at run time, which tracing cannot see.
  outputFileTracingIncludes: { "/**": ["./node_modules/oracledb/{package.json,index.js}", "./node_modules/oracledb/lib/**"] },
  turbopack: { root: import.meta.dirname },
  serverExternalPackages: ["better-sqlite3", "pg", "oracledb"],
  poweredByHeader: false,
  // The app has no pictures to resize, so this also closes that public endpoint.
  images: { unoptimized: true },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
      ],
    },
    // Pages get theirs in proxy.ts.
    { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }] },
  ],
};

export default config;
