# La tienda en AWS

```
yamayorista.online ── CloudFront ─┬─ /api/*            → Lambda (esta carpeta) → DynamoDB
                                  ├─ /product-images/* → S3 (fotos)
                                  └─ el resto          → S3 (web/out, sitio estático)
```

- **`api/`**: toda la API en una Lambda (Node 22, arm64). `src/index.ts` tiene la lista de rutas, `src/tienda.ts` las de la página y `src/sistema.ts` las que usa Mostrador (`/api/sistema/*`, con el header `x-sistema-token`).
- **`web/`**: Next.js exportado como sitio estático (`output: "export"`). Los `/api/*` son del mismo dominio, así que el frontend no cambió.
- **`template.yaml`**: todo lo de AWS (tablas, buckets, Lambda, CloudFront). Una tabla de DynamoDB por cada tabla de Postgres, con los mismos nombres de columna.

## Qué hace falta

- [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) con credenciales (`aws configure`, región `us-east-1`) y [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).
- Un certificado de ACM **en us-east-1** para `yamayorista.online` (CloudFront solo usa los de ahí). Se valida con un CNAME en el DNS.

## Primera vez

```bash
cd api
npm install
npm run build
sam deploy --guided --region us-east-1 --stack-name tienda
```

`--guided` pide los parámetros: el token de Mostrador (`openssl rand -hex 32`), la clave de Resend, el cliente de Google y el ARN del certificado. Se guardan en `samconfig.toml` (no se sube al repo: tiene claves).

Las fotos van al bucket `ya-webpage-010847312804710470` (ya creado; parámetro `ImagenesBucket`). El stack le pone la política para que solo CloudFront lo lea: dejarle **Block all public access** prendido. Copiar todo lo que hay en Vercel Blob (el token está en Vercel → Storage → el Blob store):

```bash
BLOB_READ_WRITE_TOKEN='vercel_blob_rw_…' npm run copiar-blob -- --seco
BLOB_READ_WRITE_TOKEN='vercel_blob_rw_…' npm run copiar-blob
```

Copiar los datos (primero en seco, para ver qué hay):

```bash
DATABASE_URL='postgresql://…neon…' npm run migrar -- --seco
DATABASE_URL='postgresql://…neon…' npm run migrar
```

Subir el sitio:

```bash
cd ../web
pnpm publicar
```

Ya se puede probar en la dirección de `cloudfront.net` que muestra la salida `CloudFront` del stack (el login con Google ahí no anda: vuelve al dominio real).

## El cambio de dominio

1. Apagar el envío de Mostrador a la página (o cerrar Mostrador) para que no entren cambios.
2. `npm run migrar` de nuevo: deja DynamoDB igual que Neon.
3. En el DNS, apuntar `yamayorista.online` a la dirección de CloudFront (ALIAS/ANAME o CNAME).
4. Pasar Mostrador a la versión que habla con `/api/sistema` y cargarle el token.
5. Después de eso **no** correr más `migrar`: pisaría los pedidos nuevos.

Google OAuth y Resend no cambian: la dirección de vuelta sigue siendo `https://yamayorista.online/api/auth/oauth/google/callback`.

## Después

- Cambios en la API: `npm run deploy` (build + `sam deploy`).
- Cambios en la página: `pnpm publicar` en `web/`.
- Logs de la API: `sam logs -n Api --stack-name tienda --tail`.
