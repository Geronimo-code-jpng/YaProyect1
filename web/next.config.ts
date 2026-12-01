import type { NextConfig } from "next";
import { MAX_WIDTH, VARIANT_WIDTHS } from "./lib/imageVariants";

const nextConfig: NextConfig = {
  // Sitio estático: se sube a S3 y lo sirve CloudFront. La API es una Lambda
  // aparte (../api), en el mismo dominio bajo /api/*.
  output: "export",
  images: {
    // Las fotos de producto se guardan en S3 ya achicadas y el loader solo
    // elige la copia que corresponde.
    loader: "custom",
    loaderFile: "./lib/imageLoader.ts",
    // Los candidatos del srcset son exactamente los anchos que existen en S3,
    // así ninguno se repite.
    imageSizes: [VARIANT_WIDTHS[0]],
    deviceSizes: [...VARIANT_WIDTHS.slice(1), MAX_WIDTH],
  },
  // Solo para `next dev`: API_REMOTA (en .env.local) manda los /api/* a la
  // tienda publicada. En el sitio exportado no aplica.
  async rewrites() {
    const remota = process.env.API_REMOTA;
    return remota ? { beforeFiles: [{ source: "/api/:path*", destination: `${remota}/api/:path*` }], afterFiles: [], fallback: [] } : [];
  },
};

export default nextConfig;
