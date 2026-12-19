import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pins the tracing root to this folder (lockfiles outside confuse Next).
  outputFileTracingRoot: path.join(__dirname),
  allowedDevOrigins: ["*.trycloudflare.com"],
  experimental: {
    // The proxy buffers the request body to forward it to the route, with a default cap of
    // 10 MB (above that it truncates). Attachments go up to 64 MB on the send routes.
    proxyClientMaxBodySize: "70mb",
  },
};

export default nextConfig;
