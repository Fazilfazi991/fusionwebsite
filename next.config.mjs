/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/admin/investment/**": ["./lib/investment/templates/*.pdf"],
    "/api/investment/onboarding/agreement": ["./lib/investment/templates/agreement-*.pdf"]
  },
  async headers() {
    return ["/investment/:path*", "/admin/investments/:path*"].map((source) => ({
      source,
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]
    }));
  },
  async rewrites() {
    return [
      {
        source: "/hamdee-crm",
        destination: "/hamdee-crm/index.html"
      },
      {
        source: "/computer-technology-crm",
        destination: "/computer-technology-crm/index.html"
      },
      {
        source: "/demo/emerald-interlink",
        destination: "/demo/emerald-interlink/index.html"
      }
    ];
  }
};

export default nextConfig;
