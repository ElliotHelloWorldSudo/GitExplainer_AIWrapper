import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Dockerfile builds a self-contained server; `next start` and Vercel don't need it.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
};

export default nextConfig;
