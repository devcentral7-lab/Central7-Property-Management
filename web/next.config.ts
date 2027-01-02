import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(process.cwd(), ".."),
  experimental: {
    // Photo uploads go one file per request; Vercel rejects bodies over 4.5 MB.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  outputFileTracingIncludes: {
    "/app/finance/payment-vouchers/*": ["./public/signature.png"],
    "/api/properties/[ref]/pdf": [
      "./public/logo-light.png",
      // pdfkit loads its built-in fonts via createRequire("#standard-fonts/…"),
      // which resolves to the .cjs files that the tracer doesn't follow.
      "./node_modules/pdfkit/js/standard-fonts/**/*",
    ],
  },
};

export default nextConfig;
