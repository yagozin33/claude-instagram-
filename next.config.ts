import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Importação de planilhas (até 5 MB) passa por Server Actions.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  poweredByHeader: false,
  images: { remotePatterns: [{ protocol: "https", hostname: "**.cdninstagram.com" }, { protocol: "https", hostname: "**.fbcdn.net" }] },
};

export default nextConfig;
