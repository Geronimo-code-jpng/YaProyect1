import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import { MAX_WIDTH, VARIANT_WIDTHS, variantPath } from "../../web/lib/imageVariants";

// Las fotos que suben los admins se redimensionan a MAX_WIDTH y se pasan a
// WebP, más las copias chicas que elige web/lib/imageLoader.ts. Van al bucket
// de imágenes, que CloudFront sirve en /product-images/*.
//
// Cada subida tiene un nombre nuevo (product-images/59/<hora>.webp): CloudFront
// guarda las fotos un año, así que pisar el mismo archivo seguiría mostrando la
// vieja. Las anteriores del producto se borran.
const WEBP_QUALITY = 72;
const UN_ANIO = "public, max-age=31536000, immutable";
const s3 = new S3Client({});
const BUCKET = process.env.BUCKET_IMAGENES!;
const SITE_URL = process.env.SITE_URL!;

const subir = (Key: string, Body: Buffer) =>
  s3.send(new PutObjectCommand({ Bucket: BUCKET, Key, Body, ContentType: "image/webp", CacheControl: UN_ANIO }));

export async function guardarFotoDeProducto(id: string, original: Buffer): Promise<string> {
  const optimizada = await sharp(original)
    .rotate() // respeta la orientación EXIF
    .resize({ width: MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();

  const key = `product-images/${id}/${Date.now()}.webp`;
  await subir(key, optimizada);
  await Promise.all(
    VARIANT_WIDTHS.map(async (width) => {
      const chica = await sharp(optimizada)
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
      await subir(variantPath(key, width), chica);
    }),
  );

  // Limpieza best-effort: las fotos anteriores de este producto. Las que
  // vinieron de Vercel Blob (product-images/producto12.webp) no se tocan: desde
  // la migración de ids de 2026-10 el número del archivo no es el Id del
  // producto, y borrarla podría dejar sin foto a otro.
  try {
    const base = key.replace(/\.webp$/, "");
    const viejas: string[] = [];
    const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `product-images/${id}/` }));
    for (const o of r.Contents ?? []) {
      if (o.Key && !o.Key.startsWith(base)) viejas.push(o.Key);
    }
    if (viejas.length) {
      await s3.send(new DeleteObjectsCommand({
        Bucket: BUCKET,
        Delete: { Objects: viejas.map((Key) => ({ Key })) },
      }));
    }
  } catch (e) {
    console.error("No se pudieron borrar las fotos viejas:", e);
  }

  return `${SITE_URL}/${key}`;
}
