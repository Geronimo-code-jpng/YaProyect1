# La tienda en AWS

```
yamayorista.online ── CloudFront ─┬─ /api/*            → Lambda (esta carpeta) → DynamoDB
                                  ├─ /product-images/* → S3 (fotos)
                                  └─ el resto          → S3 (web/out, sitio estático)
```

- **`api/`**: toda la API en una Lambda (Node 22, arm64). `src/index.ts` tiene la lista de rutas, `src/tienda.ts` las de la página y `src/sistema.ts` las que usa Mostrador (`/api/sistema/*`, con el header `x-sistema-token`).
- **`web/`**: Next.js exportado como sitio estático (`output: "export"`). Los `/api/*` son del mismo dominio, así que el frontend no cambió.
- Una tabla de DynamoDB por cada tabla de Postgres, con los mismos nombres de columna.

Se arma a mano desde la consola: el paso a paso está en **[CONSOLA.md](CONSOLA.md)**.

## Scripts

- `npm run zip`: arma `lambda.zip` para subir a la Lambda.
- `npm run copiar-blob`: copia todo Vercel Blob al bucket de fotos (`BLOB_READ_WRITE_TOKEN=…`, `--seco` para solo contar).
- `npm run migrar`: copia Neon a DynamoDB (`DATABASE_URL=…`, `--seco` para solo contar). No correrlo después del cambio de dominio.
