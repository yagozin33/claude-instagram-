import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Importação de planilhas (até 5 MB) passa por Server Actions.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  poweredByHeader: false,
  // "Campanhas" passou a se chamar "Prospecções": links antigos continuam funcionando.
  async redirects() {
    return [
      { source: "/campanhas", destination: "/prospeccoes", permanent: true },
      { source: "/campanhas/:path*", destination: "/prospeccoes/:path*", permanent: true },
    ];
  },
  images: { remotePatterns: [{ protocol: "https", hostname: "**.cdninstagram.com" }, { protocol: "https", hostname: "**.fbcdn.net" }] },
};

export default nextConfig;
