// Publica el sitio estático: arma out/, lo sube al bucket y limpia el caché de
// CloudFront. Necesita el AWS CLI con credenciales; el bucket y la distribución
// salen de las salidas del stack de ../api (sam deploy).
//   pnpm publicar               (stack "tienda")
//   STACK=otro pnpm publicar
import { execSync } from "node:child_process";

const STACK = process.env.STACK || "tienda";
const sh = (c) => execSync(c, { stdio: "inherit" });
const salida = (clave) =>
  execSync(`aws cloudformation describe-stacks --stack-name ${STACK} --query "Stacks[0].Outputs[?OutputKey=='${clave}'].OutputValue" --output text`)
    .toString().trim();

const bucket = salida("BucketSitio");
const distribucion = salida("DistribucionId");

sh("npx next build");
// Lo de _next/static lleva un hash en el nombre: se guarda un año.
sh(`aws s3 sync out/_next s3://${bucket}/_next --delete --cache-control "public, max-age=31536000, immutable"`);
// El resto (los .html, las fotos de /public) se revalida siempre.
sh(`aws s3 sync out s3://${bucket} --delete --exclude "_next/*" --cache-control "public, max-age=0, must-revalidate"`);
sh(`aws cloudfront create-invalidation --distribution-id ${distribucion} --paths "/*" --query Invalidation.Id --output text`);
