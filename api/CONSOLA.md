# Armar la tienda en AWS desde la consola

Todo en **us-east-1 (N. Virginia)**. Los nombres de las tablas tienen que ser exactamente estos, porque los usan la Lambda y el script de migración.

```
yamayorista.online ── CloudFront ─┬─ /api/*            → Lambda tienda-api → DynamoDB (tablas tienda-*)
                                  ├─ /product-images/* → S3 ya-webpage-010847312804710470 (fotos, ya copiadas)
                                  └─ el resto          → S3 del sitio (web/out)
```

Antes de empezar, en una terminal:

```bash
cd ~/proyectos/YaProyect1/api && npm run zip      # arma api/lambda.zip
openssl rand -hex 32                              # el token de Mostrador: guardalo
```

---

## 1. DynamoDB: 9 tablas

DynamoDB → **Create table**. En todas:
- **Table settings → Customize settings → Capacity mode: On-demand.**
- Sin sort key, salvo en los índices que lo dicen.

| Tabla | Partition key | Tipo |
|---|---|---|
| `tienda-productos` | `Id` | Number |
| `tienda-ids-anteriores` | `id_anterior` | Number |
| `tienda-categorias` | `id` | String |
| `tienda-configuracion` | `id` | Number |
| `tienda-perfiles` | `id` | String |
| `tienda-pedidos` | `id` | Number |
| `tienda-carritos` | `session_id` | String |
| `tienda-recuperacion` | `token` | String |
| `tienda-contadores` | `nombre` | String |

**Índices** (en la misma pantalla de crear: *Secondary indexes → Create global index*; Projection: **All**):

- `tienda-perfiles`:
  - `por_email`: partition key `email_norm` (String), sin sort key.
- `tienda-pedidos` (los tres con sort key `id`, Number):
  - `por_usuario`: partition key `user_id` (String).
  - `por_fuente`: partition key `fuente` (String).
  - `pendientes_sistema`: partition key `sin_recibir` (String).

Después de crearlas:
- `tienda-recuperacion` → **Additional settings → Time to Live → Turn on**, atributo `ttl`.
- `tienda-productos`, `tienda-perfiles` y `tienda-pedidos` → **Backups → Point-in-time recovery → Edit → On** (por si se borra algo).

## 2. S3: el bucket del sitio

S3 → **Create bucket**:
- Nombre: el que quieras, por ejemplo `ya-sitio-<números>`. Anotalo.
- Región us-east-1, **Block all public access: prendido**. Lo demás por defecto.

El de las fotos (`ya-webpage-010847312804710470`) ya existe: no se toca. La política de los dos se agrega en el paso 5.

## 3. Lambda: la API

Lambda → **Create function → Author from scratch**:
- Nombre: `tienda-api`
- Runtime: **Node.js 22.x**
- Architecture: **arm64** (tiene que ser esta: `sharp` viene compilado para arm64)
- Permissions: *Create a new role with basic Lambda permissions*.
- **Advanced settings → Enable function URL** → Auth type: **NONE**.

Ya creada:

1. **Code → Upload from → .zip file** → `api/lambda.zip`. Handler (en *Runtime settings*): `index.handler`.
2. **Configuration → General configuration → Edit**: Memory **1024 MB**, Timeout **30 s**.
3. **Configuration → Environment variables → Edit**:

   | Clave | Valor |
   |---|---|
   | `SITE_URL` | `https://yamayorista.online` |
   | `RESEND_API_KEY` | la de Resend (está en Vercel) |
   | `GOOGLE_CLIENT_ID` | el de Google (está en Vercel) |
   | `GOOGLE_CLIENT_SECRET` | el de Google (está en Vercel) |
   | `SISTEMA_TOKEN` | el que generaste con `openssl` |
   | `BUCKET_IMAGENES` | `ya-webpage-010847312804710470` |
   | `T_PRODUCTOS` | `tienda-productos` |
   | `T_IDS_ANTERIORES` | `tienda-ids-anteriores` |
   | `T_CATEGORIAS` | `tienda-categorias` |
   | `T_CONFIGURACION` | `tienda-configuracion` |
   | `T_PERFILES` | `tienda-perfiles` |
   | `T_PEDIDOS` | `tienda-pedidos` |
   | `T_CARRITOS` | `tienda-carritos` |
   | `T_RECUPERACION` | `tienda-recuperacion` |
   | `T_CONTADORES` | `tienda-contadores` |

4. **Configuration → Permissions →** clic en el rol → **Add permissions → Create inline policy → JSON**, pegar esto y guardarla como `tienda-api-datos`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
                    "dynamodb:Query", "dynamodb:Scan", "dynamodb:BatchGetItem", "dynamodb:BatchWriteItem"],
         "Resource": ["arn:aws:dynamodb:us-east-1:945379027829:table/tienda-*",
                      "arn:aws:dynamodb:us-east-1:945379027829:table/tienda-*/index/*"]
       },
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::ya-webpage-010847312804710470/*"
       },
       {
         "Effect": "Allow",
         "Action": "s3:ListBucket",
         "Resource": "arn:aws:s3:::ya-webpage-010847312804710470"
       }
     ]
   }
   ```

5. **Configuration → Function URL**: copiar la dirección (`https://xxxx.lambda-url.us-east-1.on.aws/`).

**Probar:** abrir `<Function URL>api/configuracion` en el navegador. Con las tablas vacías tiene que contestar JSON (no un error 500). Si da 403, en **Configuration → Permissions → Resource-based policy** tienen que estar `lambda:InvokeFunctionUrl` **y** `lambda:InvokeFunction` para todos (`*`); si falta el segundo, *Add permissions → Function URL* lo agrega. Los errores se ven en **Monitor → View CloudWatch logs**.

## 4. CloudFront

### 4.1 La función de rutas

CloudFront → **Functions → Create function**: nombre `tienda-rutas`, runtime **cloudfront-js-2.0**. En *Build* pegar esto, **Save changes** y en *Publish* → **Publish function**:

```js
function handler(event) {
  var r = event.request;
  if (r.headers.host && r.headers.host.value === 'www.yamayorista.online') {
    var q = Object.keys(r.querystring).map(function (k) { return k + '=' + r.querystring[k].value; }).join('&');
    return { statusCode: 301, statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://yamayorista.online' + r.uri + (q ? '?' + q : '') } } };
  }
  var u = r.uri;
  if (u.indexOf('/producto/') === 0) { r.uri = '/producto/_.html'; return r; }
  if (u === '/') { r.uri = '/index.html'; return r; }
  if (u.length > 1 && u.charAt(u.length - 1) === '/') u = u.slice(0, -1);
  if (u.lastIndexOf('.') < u.lastIndexOf('/')) r.uri = u + '.html';
  return r;
}
```

(`/productos` → `/productos.html`, y todas las `/producto/59` → una sola página que lee el id de la dirección. `www.yamayorista.online/...` → 301 a `yamayorista.online/...`.)

### 4.2 La política de caché de la API

CloudFront → **Policies → Cache → Create cache policy**:
- Nombre `tienda-api`.
- TTL: Minimum **0**, Default **0**, Maximum **86400**.
- Headers: **None**. Cookies: **None**. Query strings: **All**.
- Compression: Gzip y Brotli tildados.

Así la API decide: el catálogo se guarda 1 minuto (lo dice su `Cache-Control`) y el resto no se guarda.

### 4.3 La distribución

CloudFront → **Create distribution**. Si ofrece planes, elegir el **gratis** o **pago por uso**.

**Origen principal (el sitio):**
- Origin domain: el bucket del sitio del paso 2.
- Origin access: **Origin access control settings** → *Create new OAC* (por defecto está bien).
- Viewer protocol policy: **Redirect HTTP to HTTPS**.
- Cache policy: **CachingOptimized**.
- Function associations → **Viewer request**: CloudFront Functions → `tienda-rutas`.
- WAF: **no** (cuesta aparte).
- Default root object: `index.html`.
- Alternate domain / certificado: **nada por ahora** (se agrega en el paso 7).

Crearla. Arriba aparece un aviso para **copiar la política del bucket**: copiarla y pegarla en el bucket del sitio (S3 → bucket → Permissions → Bucket policy).

Ya creada, en la distribución:

**Origins → Create origin** (dos veces):
1. Las fotos: Origin domain `ya-webpage-010847312804710470.s3.us-east-1.amazonaws.com`, Origin access **OAC** (el mismo de antes). Copiar la política que ofrece y pegarla en ese bucket.
2. La API: Origin domain = la Function URL **sin** `https://` ni la `/` del final (`xxxx.lambda-url.us-east-1.on.aws`), Protocol **HTTPS only**.

**Behaviors → Create behavior** (dos veces):

| Path pattern | Origin | Viewer protocol | Allowed methods | Cache policy | Origin request policy |
|---|---|---|---|---|---|
| `/api/*` | la Lambda | Redirect HTTP to HTTPS | **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE** | `tienda-api` | **AllViewerExceptHostHeader** |
| `/product-images/*` | el bucket de fotos | Redirect HTTP to HTTPS | GET, HEAD | CachingOptimized | ninguna |

**Error pages → Create custom error response** (dos veces): código **403** y **404** → *Customize error response: Yes* → response page path `/404.html`, HTTP response code **404**, Error caching minimum TTL **60**.

Anotar el **Distribution domain name** (`dxxxx.cloudfront.net`) y el **ID** (`E…`).

## 5. Revisar las políticas de los buckets

Cada bucket tiene que tener una política parecida a esta (con su nombre y el ID de tu distribución). Es la que CloudFront ofrece copiar:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "cloudfront.amazonaws.com" },
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::<bucket>/*",
    "Condition": { "StringEquals": { "AWS:SourceArn": "arn:aws:cloudfront::945379027829:distribution/<ID>" } }
  }]
}
```

## 6. Subir el sitio y los datos

```bash
cd ~/proyectos/YaProyect1/web && BUCKET_SITIO=<bucket del sitio> DISTRIBUCION=<ID> pnpm publicar
```

Para copiar los datos de Neon, primero en seco:

```bash
cd ~/proyectos/YaProyect1/api && DATABASE_URL='postgresql://…neon…' SITE_URL=https://yamayorista.online npm run migrar -- --seco
```

Abrir `https://dxxxx.cloudfront.net`: tiene que verse la tienda con productos y fotos. El login con Google ahí no anda, porque vuelve al dominio real.

## 7. El cambio de dominio (al final)

1. **Certificado:** ACM (en us-east-1) → Request → Public → `yamayorista.online` y `www.yamayorista.online` → validación DNS: agregar los CNAME que muestra en el DNS y esperar *Issued*.
2. Distribución → **General → Edit**: Alternate domain names `yamayorista.online` y `www.yamayorista.online`, Custom SSL certificate el de ACM. (`www` lo redirige la función `tienda-rutas`.)
3. Apagar Mostrador y correr `npm run migrar` sin `--seco`: deja DynamoDB igual que Neon.
4. En el DNS, `yamayorista.online` → el `dxxxx.cloudfront.net` (ALIAS/ANAME) y `www` → CNAME al mismo `dxxxx.cloudfront.net`.
5. En Mostrador, versión nueva: Configuración → Página web → `https://sistema:<SISTEMA_TOKEN>@yamayorista.online` → Probar → Activar.
6. Después de esto **no** volver a correr `migrar`: pisaría los pedidos nuevos.

## 8. Deploy automático con GitHub Actions

El workflow `.github/workflows/deploy.yml` publica la API y el sitio con cada push a `main` que toque `api/` o `web/`. Entra a AWS con OIDC: no hay claves guardadas en GitHub. Se configura una sola vez.

1. **IAM → Identity providers → Add provider** (si no está ya): OpenID Connect, Provider URL `https://token.actions.githubusercontent.com`, Audience `sts.amazonaws.com`.

2. **IAM → Roles → Create role → Custom trust policy**, pegar esto. Solo deja entrar a la rama `main` de este repo:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Principal": { "Federated": "arn:aws:iam::945379027829:oidc-provider/token.actions.githubusercontent.com" },
       "Action": "sts:AssumeRoleWithWebIdentity",
       "Condition": {
         "StringEquals": {
           "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
           "token.actions.githubusercontent.com:sub": "repo:Geronimo-code-jpng/YaProyect1:ref:refs/heads/main"
         }
       }
     }]
   }
   ```

   Sin agregar permisos, nombre `tienda-publicar-github`, crear.

3. En el rol → **Add permissions → Create inline policy → JSON**, con el bucket del sitio y el ID de la distribución, y guardarla como `tienda-publicar`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["lambda:UpdateFunctionCode", "lambda:GetFunctionConfiguration"],
         "Resource": "arn:aws:lambda:us-east-1:945379027829:function:tienda-api"
       },
       {
         "Effect": "Allow",
         "Action": "s3:ListBucket",
         "Resource": "arn:aws:s3:::<bucket del sitio>"
       },
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::<bucket del sitio>/*"
       },
       {
         "Effect": "Allow",
         "Action": "cloudfront:CreateInvalidation",
         "Resource": "arn:aws:cloudfront::945379027829:distribution/<ID>"
       }
     ]
   }
   ```

4. En GitHub → repo → **Settings → Secrets and variables → Actions → Variables → New repository variable**:

   | Variable | Valor |
   |---|---|
   | `AWS_ROLE_ARN` | `arn:aws:iam::945379027829:role/tienda-publicar-github` |
   | `BUCKET_SITIO` | el bucket del sitio (paso 2) |
   | `DISTRIBUCION` | el ID de CloudFront (`E…`) |

5. **Probar:** GitHub → Actions → *Deploy a AWS* → **Run workflow** en `main`. Si *Entrar a AWS* dice `Not authorized to perform sts:AssumeRoleWithWebIdentity`, el `sub` del paso 2 no coincide con el repo o la rama.

Las variables de entorno de la Lambda no las toca el deploy: se siguen cambiando desde la consola.

## Después

- **Cambios en la API y en la página:** se publican solos al llegar a `main` (paso 8). A mano, si hace falta:
- **La API:** `npm run zip` en `api/` y en Lambda → Code → Upload from → .zip.
- **La página:** `pnpm publicar` en `web/` (con las mismas dos variables).
- **Logs de la API:** Lambda → tienda-api → Monitor → View CloudWatch logs.
