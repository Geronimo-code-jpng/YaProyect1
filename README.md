# YA Mayorista

E-commerce mayorista con panel de administración, conectado al sistema del negocio (Mostrador).

## Stack (AWS, us-east-1)

```
yamayorista.online ── CloudFront ─┬─ /api/*            → Lambda tienda-api → DynamoDB (tablas tienda-*)
                                  ├─ /product-images/* → S3 (fotos)
                                  └─ el resto          → S3 (web/out, sitio estático)
```

- **`web/`**: Next.js exportado como sitio estático (`output: "export"`). Se publica con `pnpm publicar` (ver [web/README.md](web/README.md)).
- **`api/`**: toda la API en una Lambda. Detalle en [api/README.md](api/README.md) y armado paso a paso en [api/CONSOLA.md](api/CONSOLA.md).
- **Deploy:** cada push a `main` que toque `api/` o `web/` publica todo en AWS con GitHub Actions ([deploy.yml](.github/workflows/deploy.yml)). La configuración inicial está en [api/CONSOLA.md](api/CONSOLA.md), paso 8.
- **Mostrador** se conecta por la API (`/api/sistema/*`) con la dirección `https://sistema:<SISTEMA_TOKEN>@yamayorista.online`.
- **Emails** (recuperar contraseña, recordatorios): [Resend](https://resend.com), con `RESEND_API_KEY` en la Lambda.
- `db/schema.sql`: el schema de la base Postgres anterior (Neon), de referencia: las tablas de DynamoDB usan los mismos nombres de columna.

## Login con Google (OAuth 2.0)

Flujo Authorization Code + PKCE (`api/src/oauth.ts`). Requiere `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` en la Lambda, de un cliente OAuth "Aplicación web" en [Google Cloud Console](https://console.cloud.google.com/apis/credentials), con esta URI de redireccionamiento autorizada:

- `https://yamayorista.online/api/auth/oauth/google/callback`

Si el email de Google ya tiene cuenta, entra a esa cuenta; si no, se crea el perfil sin contraseña ni teléfono (el teléfono se pide en el primer pedido).
