/**
 * Copia la tienda de Neon + Vercel Blob a DynamoDB + S3 (las tablas de CONSOLA.md).
 *
 *   DATABASE_URL=postgresql://… npm run migrar -- --seco    (solo cuenta)
 *   DATABASE_URL=postgresql://… npm run migrar              (copia)
 *
 * Se puede correr varias veces: pisa lo que haya con lo de Neon. La idea es
 * correrla una vez para probar y otra justo antes de cambiar el dominio, con
 * Mostrador apagado para que no entren cambios en el medio. NO correrla después
 * del cambio: pisaría los pedidos nuevos y la numeración.
 *
 * Las fotos: cada "Imagen" que apunta a Vercel Blob se copia al bucket con la
 * misma clave (product-images/producto12.webp y sus .w256/.w512) y la URL pasa
 * a SITE_URL/product-images/…, que CloudFront sirve desde S3.
 */
import { neon } from "@neondatabase/serverless";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, BatchWriteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { VARIANT_WIDTHS, variantPath } from "../../web/lib/imageVariants.ts";

const SECO = process.argv.includes("--seco");
const SITE_URL = process.env.SITE_URL || "https://yamayorista.online";
const sql = neon(process.env.DATABASE_URL!);

// Los nombres que se usan al crearlas en la consola (CONSOLA.md)
const salida = {
  BucketImagenes: process.env.BUCKET_IMAGENES || "ya-webpage-010847312804710470",
  TablaProductos: "tienda-productos", TablaIdsAnteriores: "tienda-ids-anteriores",
  TablaCategorias: "tienda-categorias", TablaConfiguracion: "tienda-configuracion",
  TablaPerfiles: "tienda-perfiles", TablaPedidos: "tienda-pedidos", TablaCarritos: "tienda-carritos",
  TablaContadores: "tienda-contadores",
};
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" }), { marshallOptions: { removeUndefinedValues: true } });
const s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });

// row_to_json: los numeric/bigint llegan como número y las fechas como texto
const leer = async (tabla: string) =>
  ((await sql.query(`SELECT row_to_json(t) AS j FROM ${tabla} t`)) as { j: Record<string, any> }[]).map((r) => r.j);

// Las horas con zona ("2026-11-02T13:17:00.123+00:00") pasan a ISO en UTC,
// que es lo que escribe la API y lo que compara como texto.
const CON_ZONA = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const normalizar = (fila: Record<string, any>) => {
  for (const [k, v] of Object.entries(fila)) {
    if (typeof v === "string" && CON_ZONA.test(v)) fila[k] = new Date(v).toISOString();
  }
  return fila;
};

async function escribir(tabla: string, items: Record<string, any>[]) {
  for (let i = 0; i < items.length; i += 25) {
    let pedido: Record<string, any>[] | undefined = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    while (pedido?.length) {
      const r: { UnprocessedItems?: Record<string, any[]> } = await doc.send(new BatchWriteCommand({ RequestItems: { [tabla]: pedido } }));
      pedido = r.UnprocessedItems?.[tabla];
      if (pedido?.length) await new Promise((ok) => setTimeout(ok, 500));
    }
  }
}

// ------------------------------------------------------------------ Datos --
const productos = (await leer("productos")).map(normalizar);
const idsAnteriores = (await leer("productos_ids_anteriores")).map(normalizar);
const categorias = await leer("categorias");
const configuracion = (await leer("configuracion")).map(normalizar);
const perfiles = (await leer("perfiles")).map(normalizar).map((p) => {
  const norm = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
  return norm ? { ...p, email_norm: norm } : p; // clave de índice: sin email no va
});
const pedidos = (await leer("pedidos")).map(normalizar).map((p) => {
  if (!p.user_id) delete p.user_id; // clave de índice: no puede ser null
  if (p.fuente === "web" && !p.sistema_recibido_en) p.sin_recibir = "1";
  return p;
});
// session_id es la clave; el id numérico de Postgres ya no hace falta
const carritos = (await leer("carrito_actividad")).map(normalizar).map(({ id: _id, ...c }) => c);
// email_recovery no se copia: son códigos de 30 minutos.

console.log({
  productos: productos.length, idsAnteriores: idsAnteriores.length, categorias: categorias.length,
  configuracion: configuracion.length, perfiles: perfiles.length, pedidos: pedidos.length, carritos: carritos.length,
});

// ------------------------------------------------------------------ Fotos --
const BLOB = /^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\/(.+\.webp)$/;
const conFoto = productos.filter((p) => typeof p.Imagen === "string" && BLOB.test(p.Imagen));
const otras = productos.filter((p) => p.Imagen && !BLOB.test(p.Imagen));
console.log(`Fotos en Blob: ${conFoto.length}. Con otra dirección (quedan como están): ${otras.length}`);
if (SECO) process.exit(0);

const bajar = async (url: string) => {
  const r = await fetch(url);
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
};
const subir = (Key: string, Body: Buffer) =>
  s3.send(new PutObjectCommand({
    Bucket: salida.BucketImagenes, Key, Body, ContentType: "image/webp",
    CacheControl: "public, max-age=31536000, immutable",
  }));

const copiadas = new Set<string>();
for (const p of conFoto) {
  const url: string = p.Imagen;
  const clave = BLOB.exec(url)![1];
  if (!copiadas.has(clave)) {
    const original = await bajar(url);
    if (!original) {
      console.warn(`  ✗ ${p.Id}: no se pudo bajar ${url} (queda la dirección vieja)`);
      continue;
    }
    await subir(clave, original);
    for (const w of VARIANT_WIDTHS) {
      const chica = (await bajar(variantPath(url, w)))
        ?? await sharp(original).resize({ width: w, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
      await subir(variantPath(clave, w), chica);
    }
    copiadas.add(clave);
  }
  p.Imagen = `${SITE_URL}/${clave}`;
}
console.log(`Fotos copiadas: ${copiadas.size}`);

// --------------------------------------------------------------- Escribir --
await escribir(salida.TablaProductos!, productos);
await escribir(salida.TablaIdsAnteriores!, idsAnteriores);
await escribir(salida.TablaCategorias!, categorias);
await escribir(salida.TablaConfiguracion!, configuracion);
await escribir(salida.TablaPerfiles!, perfiles);
await escribir(salida.TablaPedidos!, pedidos);
await escribir(salida.TablaCarritos!, carritos);

// El próximo pedido sigue la numeración de Postgres
const maximo = Math.max(0, ...pedidos.map((p) => Number(p.id)));
await doc.send(new PutCommand({ TableName: salida.TablaContadores!, Item: { nombre: "pedidos", valor: maximo } }));
console.log(`Listo. Próximo pedido: ${maximo + 1}`);
