// Publica el sitio estático: arma out/, lo sube al bucket y limpia el caché de
// CloudFront. Necesita el AWS CLI con credenciales.
//   BUCKET_SITIO=… DISTRIBUCION=E123… pnpm publicar
import { execSync } from "node:child_process";

const sh = (c) => execSync(c, { stdio: "inherit" });
const bucket = process.env.BUCKET_SITIO;
const distribucion = process.env.DISTRIBUCION;
if (!bucket || !distribucion) {
  console.error("Faltan BUCKET_SITIO (el bucket del sitio) y DISTRIBUCION (el ID de la distribución de CloudFront)");
  process.exit(1);
}

sh("npx next build");
// Lo de _next/static lleva un hash en el nombre: se guarda un año.
sh(`aws s3 sync out/_next s3://${bucket}/_next --delete --cache-control "public, max-age=31536000, immutable"`);
// El resto (los .html, las fotos de /public) se revalida siempre.
sh(`aws s3 sync out s3://${bucket} --delete --exclude "_next/*" --cache-control "public, max-age=0, must-revalidate"`);
sh(`aws cloudfront create-invalidation --distribution-id ${distribucion} --paths "/*" --query Invalidation.Id --output text`);
