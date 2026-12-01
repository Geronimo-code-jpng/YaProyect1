/**
 * Copia TODO lo que hay en Vercel Blob al bucket de imágenes, con la misma
 * clave (product-images/producto12.webp → s3://<bucket>/product-images/producto12.webp).
 *
 *   BLOB_READ_WRITE_TOKEN=… npm run copiar-blob -- --seco   (solo cuenta)
 *   BLOB_READ_WRITE_TOKEN=… npm run copiar-blob             (copia)
 *   BUCKET=otro …                                           (bucket ≠ el de template.yaml)
 *
 * Se puede correr las veces que haga falta: lo que ya está en el bucket con el
 * mismo tamaño se saltea. No cambia las direcciones de los productos: eso lo
 * hace migrar-desde-neon.mts.
 */
import { list } from "@vercel/blob";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";

const SECO = process.argv.includes("--seco");
const BUCKET = process.env.BUCKET || "ya-webpage-010847312804710470";
const s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });

const blobs: { url: string; pathname: string; size: number }[] = [];
let cursor: string | undefined;
do {
  const r = await list({ cursor, limit: 1000 });
  blobs.push(...r.blobs);
  cursor = r.hasMore ? r.cursor : undefined;
} while (cursor);

const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
console.log(`En Blob: ${blobs.length} archivos, ${mb(blobs.reduce((t, b) => t + b.size, 0))} MB → s3://${BUCKET}`);
if (SECO) process.exit(0);

const yaEsta = async (Key: string, size: number) => {
  try { return (await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key }))).ContentLength === size; }
  catch { return false; }
};

let copiados = 0, salteados = 0;
const fallas: string[] = [];
async function copiar(b: (typeof blobs)[number]) {
  if (await yaEsta(b.pathname, b.size)) { salteados++; return; }
  const r = await fetch(b.url);
  if (!r.ok) { fallas.push(`${b.pathname}: HTTP ${r.status}`); return; }
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET, Key: b.pathname, Body: Buffer.from(await r.arrayBuffer()),
    ContentType: r.headers.get("content-type") || "application/octet-stream",
    CacheControl: "public, max-age=31536000, immutable",
  }));
  copiados++;
}

// De a 8 a la vez
const cola = [...blobs];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let b = cola.shift(); b; b = cola.shift()) {
    try { await copiar(b); } catch (e) { fallas.push(`${b.pathname}: ${(e as Error).message}`); }
    if ((copiados + salteados) % 50 === 0) console.log(`  ${copiados + salteados}/${blobs.length}`);
  }
}));

console.log(`Copiados: ${copiados}. Ya estaban: ${salteados}. Fallaron: ${fallas.length}`);
for (const f of fallas) console.warn(`  ✗ ${f}`);
process.exit(fallas.length ? 1 : 0);
