# web

La tienda: Next.js exportado como sitio estático (`output: "export"`). Los `/api/*` los atiende la Lambda en el mismo dominio (ver [../api/README.md](../api/README.md)).

```bash
pnpm install
pnpm dev          # local
pnpm build        # arma out/
BUCKET_SITIO=<bucket del sitio> DISTRIBUCION=<ID de CloudFront> pnpm publicar
```

`pnpm publicar` arma `out/`, lo sube al bucket y limpia el caché de CloudFront. Necesita el AWS CLI con credenciales.
