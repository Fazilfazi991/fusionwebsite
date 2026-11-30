/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/admin/investment/**": ["./lib/investment/templates/*.pdf"],
    "/api/investment/onboarding/agreement": ["./lib/investment/templates/agreement-reference-v1.pdf"]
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
