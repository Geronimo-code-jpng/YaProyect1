import crypto, { timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { Resend } from "resend";
import { T, obtener, guardar, borrar, todos, consultar, actualizar, siguiente, ahoraIso } from "./db";
import { json, jsonCached, redirigir, leerCookie } from "./http";
import { normalizarEmail, perfilesPorEmail } from "./email";
import { promoEnvio } from "./promoEnvio";
import { acumularVentas, ventasPorProducto } from "./ventas";
import { limpiarSugeridos, resumenSugerencias } from "./sugerencias";
import { subrubroWeb } from "./subrubrosWeb";
import { abandonedCartEmail, reminderNoPurchaseEmail } from "./emailTemplates";
import { guardarFotoDeProducto } from "./imagenes";
import {
  PROVIDERS, FLOW_COOKIE, FLOW_COOKIE_PATH, callbackUrl, pkceChallenge,
  randomToken, sanitizeNext, sanitizeTipo, type OAuthFlow,
} from "./oauth";

const SITE_URL = process.env.SITE_URL || "https://yamayorista.online";
const FROM = "Ya Mayorista <no-reply@yamayorista.online>";
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type P = Record<string, string>;
const sinClave = ({ password: _p, email_norm: _e, ...resto }: Record<string, any>) => resto;
const cuerpo = (r: Request) => r.json().catch(() => null) as Promise<any>;

// ============================================================ Catálogo ====

export async function productos() {
  // Solo lo que el sistema del negocio dejó a la vista (publicado). Uno sin
  // stock SÍ se ve, con el cartel de "SIN STOCK".
  const filas = await todos(T.productos, {
    FilterExpression: "publicado = :si",
    ExpressionAttributeValues: { ":si": true },
  });
  return jsonCached(filas.map((p) => ({ ...p, subcategoria: subrubroWeb(p.subcategoria, p.nombre) })));
}

export async function producto(_r: Request, { id }: P) {
  const fila = await obtener(T.productos, { Id: Number(id) });
  if (!fila || !fila.publicado) return json({ error: "Producto no encontrado" }, 404);
  return jsonCached(fila);
}

// Ids del más vendido al menos vendido (solo pedidos pagados). Lo usa el
// carrito para sugerir.
export async function ranking() {
  const [ventas, anteriores] = await Promise.all([ventasPorProducto(), todos(T.idsAnteriores)]);
  // Un pedido viejo puede tener el id de antes de que el sistema lo cambiara
  const idActual = new Map(anteriores.map((a) => [Number(a.id_anterior), a.id_sistema]));
  const unidades = new Map<number, number>();
  for (const v of ventas.values()) {
    let id = Number(v.Id);
    if (!id) continue;
    if (idActual.has(id)) {
      const nuevo = idActual.get(id);
      if (!nuevo) continue; // se ocultó
      id = Number(nuevo);
    }
    unidades.set(id, (unidades.get(id) || 0) + v.unidades);
  }
  const orden = [...unidades.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  return jsonCached(orden, 3600, 3600);
}

export async function ofertasAleatorias() {
  const filas = await todos(T.productos, {
    FilterExpression: "publicado = :si AND attribute_exists(Oferta) AND NOT attribute_type(Oferta, :nulo)",
    ExpressionAttributeValues: { ":si": true, ":nulo": "NULL" },
  });
  for (let i = filas.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [filas[i], filas[j]] = [filas[j], filas[i]];
  }
  return jsonCached(filas.slice(0, 4), 120, 300);
}

export async function categorias() {
  return jsonCached(await todos(T.categorias));
}

export async function configuracion() {
  return jsonCached(await obtener(T.configuracion, { id: 1 }));
}

export async function configuracionEditar(r: Request) {
  const body = (await cuerpo(r)) ?? {};
  const campos: Record<string, unknown> = { updated_at: ahoraIso() };
  for (const f of ["precio_envio", "banco", "titular", "alias", "cbu", "promo_envio_desde", "promo_envio_hasta"]) {
    if (f in body) campos[f] = body[f];
  }
  return json(await actualizar(T.configuracion, { id: 1 }, campos));
}

export async function promoEnvioRuta(r: Request) {
  return json(await promoEnvio(new URL(r.url).searchParams.get("user_id")));
}

// ============================================================= Pedidos ====

// "estado", "fuente" y created_at no vienen del navegador: los fija el
// servidor. Un pedido nuevo siempre arranca "pendiente" y de la fuente "web";
// de ahí en adelante lo maneja el sistema del negocio.
const CAMPOS_PEDIDO = [
  "nombre_cliente", "telefono", "direccion", "metodo_pago", "carrito", "total", "recargo",
  "descuento_aplicado", "metodo", "horario", "notas", "user_id",
] as const;

export async function pedidoCrear(r: Request) {
  const body = (await cuerpo(r)) ?? {};

  // Envío gratis de la promo de sellos: se gasta SOLO, en el primer pedido con
  // envío que haga la cuenta cuando lo tiene. El servidor controla que coincida
  // con lo que armó el navegador, en los dos sentidos.
  const promo = body.metodo === "envio" && body.user_id ? await promoEnvio(body.user_id) : null;
  const corresponde = !!(promo?.activa && promo.gratis);
  if ((body.envio_gratis === true) !== corresponde) {
    return json({
      error: corresponde
        ? "Tenés el envío gratis disponible y no se aplicó. Recargá la página para que se descuente."
        : "El envío gratis ya no está disponible para este pedido. Recargá la página.",
    }, 409);
  }

  const pedido: Record<string, any> = {
    id: await siguiente("pedidos"),
    nombre_cliente: null, telefono: null, metodo: null, direccion: null, horario: null, notas: null,
    total: null, carrito: null, estado: "pendiente", created_at: ahoraIso(), expira_en: null,
    fuente: "web", descuento_aplicado: null, fecha_modificacion: null, modificado_por: null,
    metodo_pago: null, fecha_pago: null, pagado_manualmente: null, recargo: 0,
    envio_gratis: corresponde, sistema_recibido_en: null, sistema_estado: null,
    sistema_numero: null, sistema_motivo: null,
    // Índice "pendientes_sistema": lo que el sistema todavía no vio. Se borra
    // cuando el sistema avisa que lo recibió.
    sin_recibir: "1",
  };
  for (const f of CAMPOS_PEDIDO) if (f in body) pedido[f] = body[f];
  // Lo que sumó desde "¿Te olvidaste de algo?" (ver sugerencias.ts). Una
  // página vieja no lo manda: ese pedido queda fuera de la cuenta.
  const sugeridos = limpiarSugeridos(body.sugeridos);
  if (sugeridos) pedido.sugeridos = sugeridos;
  if (!pedido.user_id) delete pedido.user_id; // clave de un índice: no puede ser null
  await guardar(T.pedidos, pedido);

  // Las cuentas de Google nacen sin teléfono ni dirección: el primer pedido los
  // completa en el perfil. Solo llena los vacíos, nunca pisa lo que ya tiene.
  if (pedido.user_id) {
    const perfil = await obtener(T.perfiles, { id: pedido.user_id });
    if (perfil) {
      const telefono = pedido.telefono?.trim() || null;
      const direccion = pedido.metodo === "envio" ? pedido.direccion?.trim() || null : null;
      await actualizar(T.perfiles, { id: perfil.id }, {
        telefono: perfil.telefono || telefono || perfil.telefono,
        direccion: perfil.direccion || direccion || perfil.direccion,
      });
    }
  }

  const { sin_recibir: _s, ...respuesta } = pedido;
  return json({ user_id: null, ...respuesta });
}

// La tienda solo muestra los pedidos que se hicieron en la tienda (fuente "web").
export async function pedidosListar(r: Request) {
  const sp = new URL(r.url).searchParams;
  const userId = sp.get("user_id");
  const nombre = sp.get("nombre")?.toLowerCase();
  const telefono = sp.get("telefono");

  let filas;
  if (userId) {
    filas = (await consultar({
      TableName: T.pedidos,
      IndexName: "por_usuario",
      KeyConditionExpression: "user_id = :u",
      ExpressionAttributeValues: { ":u": userId },
    })).filter((p) => p.fuente === "web");
  } else if (nombre || telefono) {
    filas = (await todos(T.pedidos)).filter((p) => p.fuente === "web" && (
      (nombre && String(p.nombre_cliente ?? "").toLowerCase().includes(nombre)) ||
      (telefono && p.telefono === telefono)
    ));
  } else {
    return json([]);
  }
  filas.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return json(filas);
}

export async function pedido(_r: Request, { id }: P) {
  const fila = await obtener(T.pedidos, { id: Number(id) });
  return json(fila?.fuente === "web" ? fila : null);
}

// Los pedidos los acepta, rechaza, corrige y cobra el sistema del negocio.
export async function pedidoNoSeEdita() {
  return json({ error: "Los pedidos los maneja el sistema del negocio: no se modifican desde la página" }, 410);
}

// ============================================================= Carrito ====

// Espejo del carrito del navegador para la analítica del admin. Una fila por
// navegador (session_id).
export async function carritoActividad(r: Request) {
  const body = await cuerpo(r);
  if (!body || typeof body.session_id !== "string" || !body.session_id) return json({ ok: false });

  const items = (Array.isArray(body.items) ? body.items : []).map((it: any) => {
    const o = it ?? {};
    return {
      Id: o.Id ?? null,
      nombre: typeof o.nombre === "string" ? o.nombre : "Producto",
      cantidad: Number(o.cantidad) || 0,
      precio: Number(o.precio) || 0,
      tipo: typeof o.tipo === "string" ? o.tipo : "Bulto",
    };
  });
  const texto = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const ahora = ahoraIso();

  // No pisar la identidad conocida con nulls de una visita anónima: los
  // undefined no se tocan.
  await actualizar(T.carritos, { session_id: body.session_id }, {
    user_id: texto(body.user_id),
    nombre: texto(body.nombre),
    telefono: texto(body.telefono),
    email: texto(body.email),
    items,
    item_count: items.reduce((n: number, it: any) => n + it.cantidad, 0),
    total: items.reduce((s: number, it: any) => s + it.precio * it.cantidad, 0),
    convertido: false,
    updated_at: ahora,
  }, { existente: false, siNoHay: { created_at: ahora } });

  return json({ ok: true });
}

export async function carritoConvertir(r: Request) {
  const body = await cuerpo(r);
  if (!body || typeof body.session_id !== "string" || !body.session_id) return json({ ok: false });
  await actualizar(T.carritos, { session_id: body.session_id }, { convertido: true, updated_at: ahoraIso() });
  return json({ ok: true });
}

// ============================================================ Perfiles ====

export async function perfilPorEmail(r: Request) {
  const [fila] = await perfilesPorEmail(new URL(r.url).searchParams.get("email"));
  return json(fila ? sinClave(fila) : null);
}

export async function perfil(_r: Request, { id }: P) {
  const fila = await obtener(T.perfiles, { id });
  return json(fila ? sinClave(fila) : null);
}

export async function perfilEditar(r: Request, { id }: P) {
  const body = (await cuerpo(r)) ?? {};
  const campos: Record<string, unknown> = {};
  for (const f of ["nombre", "telefono", "direccion", "tipo_cliente", "rol"]) if (f in body) campos[f] = body[f];
  const fila = await actualizar(T.perfiles, { id }, campos);
  return json(fila ? sinClave(fila) : null);
}

// ================================================================ Auth ====

const usuario = (u: Record<string, any>) => ({
  id: u.id, email: u.email, nombre: u.nombre, rol: u.rol,
  telefono: u.telefono, direccion: u.direccion, tipo_cliente: u.tipo_cliente,
});

export async function login(r: Request) {
  const { email: escrito, password } = (await cuerpo(r)) ?? {};
  const email = normalizarEmail(escrito);
  if (!email || !password) return json({ success: false, error: "Email y contraseña son obligatorios" });

  // Puede haber más de una cuenta vieja con el mismo email escrito distinto
  // (mayúsculas): vale la que tenga esa contraseña.
  const candidatos = await perfilesPorEmail(email);
  if (!candidatos.length) return json({ success: false, error: "Usuario no encontrado" });

  for (const c of candidatos) {
    if (c.password && (await bcrypt.compare(password, c.password))) return json({ success: true, user: usuario(c) });
  }
  if (candidatos.every((c) => !c.password)) {
    return json({ success: false, error: "Esta cuenta usa Google: iniciá sesión con el botón \"Continuar con Google\"" });
  }
  return json({ success: false, error: "Contraseña incorrecta" });
}

export async function registro(r: Request) {
  const body = (await cuerpo(r)) ?? {};
  const { password, nombre, telefono, direccion, tipo_cliente } = body;
  const email = normalizarEmail(body.email);
  if (!email || !password || !nombre || !telefono) return json({ success: false, error: "Faltan campos obligatorios" });

  if ((await perfilesPorEmail(email)).length) return json({ success: false, error: "Este email ya está registrado" });

  const nuevo = {
    id: crypto.randomUUID(),
    email,
    email_norm: email,
    password: await bcrypt.hash(password, 10),
    nombre,
    telefono,
    tipo_cliente: tipo_cliente || "minorista",
    direccion: direccion || null,
    rol: "user",
    created_at: ahoraIso(),
  };
  await guardar(T.perfiles, nuevo);
  return json({ success: true, user: usuario(nuevo) });
}

const TOKEN_TTL_MS = 30 * 60 * 1000;

export async function enviarRecuperacion(r: Request) {
  const { email } = (await cuerpo(r)) ?? {};
  if (!email) return json({ success: false, error: "El email es obligatorio" });

  const [perfil] = await perfilesPorEmail(email);
  if (!perfil) return json({ success: false, error: "Este email no está registrado en el sistema" });

  const token = crypto.randomBytes(20).toString("hex");
  const vence = Date.now() + TOKEN_TTL_MS;
  await guardar(T.recuperacion, {
    token,
    profile_id: perfil.id,
    expires_at: new Date(vence).toISOString(),
    attempts: 0,
    ttl: Math.ceil(vence / 1000) + 86400, // DynamoDB borra la fila sola un día después
  });

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY no configurada");
    return json({ success: false, error: "Error enviando email" });
  }

  const { error } = await new Resend(apiKey).emails.send({
    from: "no-reply@yamayorista.online",
    to: [email],
    subject: "Recuperación de Contraseña",
    html: `
      <div style="max-width: 600px; margin: 0 auto; padding: 20px; font-family: Arial, sans-serif;">
        <h1 style="color: #333; text-align: center;">Recuperación de Contraseña</h1>
        <p style="color: #666; line-height: 1.6;">
          Hola, hemos recibido una solicitud para recuperar tu contraseña.
          Usa el siguiente token para restablecer tu contraseña:
        </p>
        <div style="background: #f5f5f5; padding: 15px; border-radius: 5px; text-align: center; margin: 20px 0;">
          <strong style="font-size: 18px; color: #FF6600;">Token: ${token}</strong>
        </div>
        <p style="color: #666; line-height: 1.6;">
          Si no solicitaste esta recuperación, puedes ignorar este email. El token vence en 30 minutos.
        </p>
        <p style="color: #999; font-size: 12px; text-align: center; margin-top: 30px;">
          Este es un email automático, por favor no responder.
        </p>
      </div>
    `,
  });
  if (error) {
    console.error("Error enviando email de recuperación:", error);
    return json({ success: false, error: "Error enviando email" });
  }
  return json({ success: true });
}

async function tokenVigente(token: unknown) {
  if (typeof token !== "string" || !token) return { error: "Código inválido o expirado" };
  const fila = await obtener(T.recuperacion, { token });
  if (!fila) return { error: "Código inválido o expirado" };
  if (!fila.expires_at || new Date(fila.expires_at) < new Date()) return { error: "Código expirado. Solicita uno nuevo." };
  return { fila };
}

export async function verificarToken(r: Request) {
  const { token, email } = (await cuerpo(r)) ?? {};
  if (!token || !email) return json({ success: false, error: "Faltan datos" });

  const { fila, error } = await tokenVigente(token);
  if (!fila) return json({ success: false, error });
  if (fila.attempts >= 3) return json({ success: false, error: "Máximo de intentos alcanzado. Solicita un nuevo código." });

  const perfil = await obtener(T.perfiles, { id: fila.profile_id });
  if (!perfil) return json({ success: false, error: "Perfil no encontrado" });

  if (perfil.email?.toLowerCase() !== String(email).toLowerCase()) {
    await actualizar(T.recuperacion, { token }, { attempts: fila.attempts + 1 });
    return json({ success: false, error: "El email no coincide con el del código" });
  }
  return json({ success: true, email: perfil.email });
}

export async function cambiarClave(r: Request) {
  const { token, newPassword } = (await cuerpo(r)) ?? {};
  if (!token || !newPassword || newPassword.length < 6) return json({ success: false, error: "Datos inválidos" });

  const { fila, error } = await tokenVigente(token);
  if (!fila) return json({ success: false, error });

  await actualizar(T.perfiles, { id: fila.profile_id }, { password: await bcrypt.hash(newPassword, 10) });
  await borrar(T.recuperacion, { token });
  return json({ success: true });
}

// --- OAuth (Authorization Code + PKCE): /api/auth/oauth/google?next=/cart&tipo=Kiosco

export async function oauthInicio(r: Request, { provider: nombre }: P) {
  const proveedor = PROVIDERS[nombre];
  const clientId = proveedor?.clientId();
  if (!proveedor || !clientId || !proveedor.clientSecret()) return redirigir(`${SITE_URL}/login?oauth_error=config`);

  const sp = new URL(r.url).searchParams;
  const flow: OAuthFlow = {
    state: randomToken(),
    verifier: randomToken(),
    next: sanitizeNext(sp.get("next")),
    tipo: sanitizeTipo(sp.get("tipo")),
  };

  const authorize = new URL(proveedor.authorizeUrl);
  authorize.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl(SITE_URL, nombre),
    response_type: "code",
    scope: proveedor.scope,
    state: flow.state,
    code_challenge: pkceChallenge(flow.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

  // lax (no strict): la vuelta desde Google es una navegación cross-site.
  return redirigir(authorize.toString(), [
    `${FLOW_COOKIE}=${encodeURIComponent(JSON.stringify(flow))}; Path=${FLOW_COOKIE_PATH}; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
  ]);
}

export async function oauthVuelta(r: Request, { provider: nombre }: P) {
  const proveedor = PROVIDERS[nombre];
  const sp = new URL(r.url).searchParams;
  const borrarCookie = `${FLOW_COOKIE}=; Path=${FLOW_COOKIE_PATH}; Max-Age=0`;
  const fallar = (code: string) => redirigir(`${SITE_URL}/login?oauth_error=${code}`, [borrarCookie]);

  if (!proveedor) return fallar("config");
  if (sp.get("error")) return fallar("cancelado"); // canceló en la pantalla de Google

  let flow: OAuthFlow;
  try {
    flow = JSON.parse(leerCookie(r, FLOW_COOKIE) ?? "");
  } catch {
    return fallar("estado");
  }
  const state = sp.get("state") ?? "";
  const code = sp.get("code");
  if (!code || typeof flow?.state !== "string" || !iguales(state, flow.state)) return fallar("estado");

  let perfilOAuth;
  try {
    const tokenRes = await fetch(proveedor.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUrl(SITE_URL, nombre),
        client_id: proveedor.clientId() ?? "",
        client_secret: proveedor.clientSecret() ?? "",
        code_verifier: flow.verifier,
      }),
    });
    if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}: ${await tokenRes.text()}`);
    const { access_token } = await tokenRes.json();
    perfilOAuth = await proveedor.fetchProfile(access_token);
  } catch (err) {
    console.error(`OAuth ${nombre}:`, err);
    return fallar("proveedor");
  }

  // Sin email verificado no se puede asociar a un perfil sin riesgo.
  if (!perfilOAuth.email || !perfilOAuth.emailVerified) return fallar("email");

  // Si ya tiene cuenta con ese email (con contraseña o no), entra a esa misma.
  let [user] = await perfilesPorEmail(perfilOAuth.email);
  if (!user) {
    // Registro: el teléfono se pide al hacer el primer pedido.
    user = {
      id: crypto.randomUUID(),
      email: perfilOAuth.email,
      email_norm: normalizarEmail(perfilOAuth.email),
      password: null,
      nombre: perfilOAuth.nombre,
      telefono: null,
      tipo_cliente: flow.tipo,
      direccion: null,
      rol: "user",
      created_at: ahoraIso(),
    };
    await guardar(T.perfiles, user);
  }

  // La sesión vive en localStorage: va en el #hash para que no quede en logs
  // del servidor ni se mande en el Referer.
  const payload = Buffer.from(JSON.stringify({
    user: { id: user.id, email: user.email, nombre: user.nombre, rol: user.rol },
    next: flow.next,
  })).toString("base64url");
  return redirigir(`${SITE_URL}/auth/oauth#${payload}`, [borrarCookie]);
}

function iguales(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

// =============================================================== Admin ====

export async function adminPedidos() {
  const filas = await todos(T.pedidos);
  filas.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return json(filas);
}

// Catálogo para el panel, también lo no publicado, con lo vendido de verdad.
export async function adminProductos() {
  const [filas, ventas] = await Promise.all([todos(T.productos), ventasPorProducto()]);
  return json(filas.map((p) => {
    const v = ventas.get(String(p.Id));
    return { ...p, unidades_vendidas: v?.unidades ?? 0, ingresos_generados: v?.ingresos ?? 0 };
  }));
}

// Lo único que se edita desde la página: lo demás lo manda el sistema.
const CAMPOS_TIENDA = ["Imagen", "mas_vendido", "oferta_express", "navidad", "Oferta"];

export async function adminProductoEditar(r: Request, { id }: P) {
  const body = (await cuerpo(r)) ?? {};
  const campos: Record<string, unknown> = {};
  for (const f of CAMPOS_TIENDA) if (f in body) campos[f] = body[f];
  if (!Object.keys(campos).length) {
    return json({ error: "Solo se puede editar la foto, más vendido, oferta express, navidad y el precio tachado" }, 400);
  }
  return json(await actualizar(T.productos, { Id: Number(id) }, campos));
}

export async function adminProductoFoto(r: Request, { id }: P) {
  const form = await r.formData();
  const file = form.get("file") as File | null;
  if (!file) return json({ success: false, error: "No se envió ningún archivo" });
  if (!file.type.startsWith("image/")) return json({ success: false, error: "El archivo no es una imagen" });

  try {
    const imageUrl = await guardarFotoDeProducto(id, Buffer.from(await file.arrayBuffer()));
    return json({ success: true, imageUrl });
  } catch (e) {
    console.error("Foto de producto:", e);
    return json({ success: false, error: "No se pudo procesar la imagen" });
  }
}

export async function adminCategoriaCrear(r: Request) {
  const { categoria } = (await cuerpo(r)) ?? {};
  if (!categoria || !String(categoria).trim()) return json({ success: false, error: "Ingresá un nombre para la categoría" });
  const nueva = { id: crypto.randomUUID(), categoria: String(categoria).trim() };
  await guardar(T.categorias, nueva);
  return json({ success: true, categoria: nueva });
}

export async function adminCategoriaBorrar(_r: Request, { id }: P) {
  await borrar(T.categorias, { id });
  return json({ success: true });
}

// --- Recordatorios por email (los dispara el admin, de a uno) -------------

async function mandar(to: string, subject: string, html: string, que: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY no configurada");
    return json({ success: false, error: "El servidor no tiene configurado el envío de emails" });
  }
  const { error } = await new Resend(apiKey).emails.send({ from: FROM, to: [to], subject, html });
  if (error) {
    console.error(`Error enviando ${que}:`, error);
    return json({ success: false, error: "Resend rechazó el envío" });
  }
  return json({ success: true });
}

const html = (h: string) => new Response(h, { headers: { "Content-Type": "text/html; charset=utf-8" } });

export async function recordatorioSinCompra(r: Request) {
  const body = await cuerpo(r);
  if (!body) return json({ success: false, error: "Body inválido" });
  const email = normalizarEmail(body.email);
  if (!email || !EMAIL_VALIDO.test(email)) return json({ success: false, error: "Email inválido" });

  const [perfil] = await perfilesPorEmail(email);
  if (!perfil) return json({ success: false, error: "No hay una cuenta con ese email" });

  const { subject, html } = reminderNoPurchaseEmail({ nombre: body.nombre || perfil.nombre });
  return mandar(email, subject, html, "recordatorio sin compra");
}

export async function recordatorioSinCompraVista(r: Request) {
  const nombre = new URL(r.url).searchParams.get("nombre") || "Juan Pérez";
  return html(reminderNoPurchaseEmail({ nombre }).html);
}

export async function recordatorioCarrito(r: Request) {
  const body = await cuerpo(r);
  if (!body) return json({ success: false, error: "Body inválido" });
  const sessionId = String(body.session_id || "").trim();
  if (!sessionId) return json({ success: false, error: "Falta session_id" });

  // Se relee la fila: email, ítems y total frescos (no se confía en el cliente).
  const fila = await obtener(T.carritos, { session_id: sessionId });
  if (!fila) return json({ success: false, error: "No se encontró ese carrito" });

  let email = normalizarEmail(fila.email);
  let nombre = fila.nombre || "";
  if (fila.user_id) {
    const perfil = await obtener(T.perfiles, { id: fila.user_id });
    if (perfil?.email) email = normalizarEmail(perfil.email);
    if (perfil?.nombre) nombre = perfil.nombre;
  }
  if (!email || !EMAIL_VALIDO.test(email)) return json({ success: false, error: "Este carrito no tiene un email asociado" });

  const items = Array.isArray(fila.items) ? fila.items : [];
  const { subject, html } = abandonedCartEmail({
    nombre,
    itemCount: fila.item_count || items.length,
    total: Number(fila.total) || 0,
    items,
    ctaUrl: `${SITE_URL}/login?email=${encodeURIComponent(email)}`,
  });
  return mandar(email, subject, html, "recordatorio de carrito abandonado");
}

export async function recordatorioCarritoVista(r: Request) {
  const nombre = new URL(r.url).searchParams.get("nombre") || "Ana Gómez";
  return html(abandonedCartEmail({
    nombre,
    itemCount: 6,
    total: 92400,
    items: [
      { nombre: "Aceite de girasol 900ml", cantidad: 2 },
      { nombre: "Arroz largo fino 1kg", cantidad: 3 },
      { nombre: "Fideos guiseros 500g", cantidad: 6 },
      { nombre: "Puré de tomate 520g", cantidad: 4 },
      { nombre: "Yerba mate 1kg", cantidad: 1 },
      { nombre: "Azúcar 1kg", cantidad: 2 },
    ],
  }).html);
}

// --- Clientes: analítica del panel -----------------------------------------

const ESTADOS_PAGADOS = new Set(["pagado"]);
const ESTADOS_MUERTOS = new Set(["rechazado", "cancelado", "vencido"]);
const HORAS_ABANDONO = 2;

type CartItem = { Id?: number | string; nombre?: string; cantidad?: number; precio?: number; precio_unitario?: number; subtotal?: number; tipo?: string };

function normTel(t?: string | null): string {
  if (!t) return "";
  return String(t).replace(/\D/g, "").replace(/^0/, "").replace(/^549?/, ""); // prefijo AR celular
}

function parseCarrito(raw: unknown): CartItem[] {
  if (Array.isArray(raw)) return raw as CartItem[];
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

const itemUnit = (it: CartItem) => Number(it.precio_unitario ?? it.precio ?? 0) || 0;

export async function adminClientes() {
  const [perfilesRows, pedidosRows, carritosRows] = await Promise.all([
    todos(T.perfiles), todos(T.pedidos), todos(T.carritos),
  ]);

  const perfilById = new Map<string, any>();
  const perfilByTel = new Map<string, any>();
  for (const p of perfilesRows) {
    perfilById.set(p.id, p);
    const t = normTel(p.telefono);
    if (t && !perfilByTel.has(t)) perfilByTel.set(t, p);
  }

  type Cliente = {
    key: string; tipo: "cuenta" | "invitado"; perfil_id: string | null; nombre: string;
    email: string | null; telefono: string | null; tipo_cliente: string | null; rol: string | null;
    registrado_en: string | null; pedidos_total: number; pedidos_pagados: number; total_gastado: number;
    total_pendiente: number; ticket_promedio: number; primer_pedido: string | null; ultimo_pedido: string | null;
    estados: Record<string, number>; compras: any[];
  };
  const clientes = new Map<string, Cliente>();
  const vacio = (key: string, tipo: Cliente["tipo"], datos: Partial<Cliente>): Cliente => ({
    key, tipo, perfil_id: null, nombre: "—", email: null, telefono: null, tipo_cliente: null, rol: null,
    registrado_en: null, pedidos_total: 0, pedidos_pagados: 0, total_gastado: 0, total_pendiente: 0,
    ticket_promedio: 0, primer_pedido: null, ultimo_pedido: null, estados: {}, compras: [], ...datos,
  });

  function clienteDePerfil(p: any): Cliente {
    const key = `cuenta:${p.id}`;
    let c = clientes.get(key);
    if (!c) {
      c = vacio(key, "cuenta", {
        perfil_id: p.id, nombre: p.nombre || "—", email: p.email || null, telefono: p.telefono || null,
        tipo_cliente: p.tipo_cliente || null, rol: p.rol || null, registrado_en: p.created_at ?? null,
      });
      clientes.set(key, c);
    }
    return c;
  }

  // Una entrada por cada cuenta (así aparecen las que nunca compraron).
  for (const p of perfilesRows) if (p.rol !== "admin") clienteDePerfil(p);

  const ingresosPorMes = new Map<string, {
    ingresos: number; pedidos: number; ingresos_cuenta: number; pedidos_cuenta: number;
    ingresos_invitado: number; pedidos_invitado: number;
  }>();

  for (const ped of pedidosRows) {
    const tel = normTel(ped.telefono);
    const perfilPorId = ped.user_id && perfilById.has(ped.user_id) ? perfilById.get(ped.user_id) : null;
    const perfilPorTel = !perfilPorId && tel ? perfilByTel.get(tel) : null;

    let c: Cliente;
    if (perfilPorId) c = clienteDePerfil(perfilPorId);
    else if (perfilPorTel) c = clienteDePerfil(perfilPorTel);
    else {
      const key = tel ? `tel:${tel}` : `pedido:${ped.id}`;
      c = clientes.get(key) ?? vacio(key, "invitado", { nombre: ped.nombre_cliente || "Invitado", telefono: ped.telefono || null });
      clientes.set(key, c);
    }

    const estado = ped.estado || "pendiente";
    const total = Number(ped.total) || 0;
    const items = parseCarrito(ped.carrito)
      .filter((it) => (Number(it.cantidad) || 0) > 0)
      .map((it) => {
        const cantidad = Number(it.cantidad) || 0;
        const precio = itemUnit(it);
        return {
          Id: it.Id ?? null, nombre: it.nombre || "Producto", cantidad, precio,
          subtotal: Number(it.subtotal ?? precio * cantidad) || 0, tipo: it.tipo || "Bulto",
        };
      });

    c.pedidos_total += 1;
    c.estados[estado] = (c.estados[estado] || 0) + 1;

    const fecha = ped.created_at ?? null;
    if (fecha) {
      if (!c.primer_pedido || fecha < c.primer_pedido) c.primer_pedido = fecha;
      if (!c.ultimo_pedido || fecha > c.ultimo_pedido) c.ultimo_pedido = fecha;
    }

    if (ESTADOS_PAGADOS.has(estado)) {
      c.pedidos_pagados += 1;
      c.total_gastado += total;
      const mes = (fecha || "").slice(0, 7);
      if (mes) {
        const m = ingresosPorMes.get(mes) || {
          ingresos: 0, pedidos: 0, ingresos_cuenta: 0, pedidos_cuenta: 0, ingresos_invitado: 0, pedidos_invitado: 0,
        };
        m.ingresos += total;
        m.pedidos += 1;
        if (c.tipo === "cuenta") { m.ingresos_cuenta += total; m.pedidos_cuenta += 1; }
        else { m.ingresos_invitado += total; m.pedidos_invitado += 1; }
        ingresosPorMes.set(mes, m);
      }
    } else if (!ESTADOS_MUERTOS.has(estado)) {
      c.total_pendiente += total;
    }

    c.compras.push({
      id: ped.id, fecha, estado, total, metodo: ped.metodo ?? null,
      metodo_pago: ped.metodo_pago ?? null, fuente: ped.fuente ?? null, items,
    });
  }

  const clientesArr = [...clientes.values()].map((c) => {
    c.compras.sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
    c.ticket_promedio = c.pedidos_pagados ? Math.round(c.total_gastado / c.pedidos_pagados) : 0;
    return c;
  });
  clientesArr.sort((a, b) => b.total_gastado - a.total_gastado);

  const corte = Date.now() - HORAS_ABANDONO * 3600 * 1000;
  const carritosAbandonados = carritosRows
    .filter((r) => !r.convertido && (r.item_count || 0) > 0 && r.updated_at != null && new Date(r.updated_at).getTime() < corte)
    .map((r) => {
      const perfil = r.user_id ? perfilById.get(r.user_id) : undefined;
      return {
        session_id: r.session_id,
        tipo: (r.user_id ? "cuenta" : "anónimo") as "cuenta" | "anónimo",
        nombre: perfil?.nombre || r.nombre || null,
        email: perfil?.email || r.email || null,
        telefono: perfil?.telefono || r.telefono || null,
        item_count: r.item_count || 0,
        total: Number(r.total) || 0,
        items: Array.isArray(r.items) ? r.items : [],
        actualizado_en: r.updated_at,
        creado_en: r.created_at,
      };
    })
    .sort((a, b) => (b.actualizado_en || "").localeCompare(a.actualizado_en || ""));

  const cuentas = clientesArr.filter((c) => c.tipo === "cuenta");
  const invitados = clientesArr.filter((c) => c.tipo === "invitado");
  const cuentasConCompra = cuentas.filter((c) => c.pedidos_pagados > 0);
  const clientesConCompra = clientesArr.filter((c) => c.pedidos_pagados > 0);
  const suma = (l: Cliente[], f: (c: Cliente) => number) => l.reduce((s, c) => s + f(c), 0);

  const ingresosTotales = suma(clientesConCompra, (c) => c.total_gastado);
  const pedidosPagadosTotal = suma(clientesConCompra, (c) => c.pedidos_pagados);
  const ingresosCuenta = suma(cuentas, (c) => c.total_gastado);
  const pedidosCuenta = suma(cuentas, (c) => c.pedidos_pagados);
  const ingresosInvitado = suma(invitados, (c) => c.total_gastado);
  const pedidosInvitado = suma(invitados, (c) => c.pedidos_pagados);
  const totalCarritos = carritosRows.filter((r) => (r.item_count || 0) > 0).length;
  const carritosConvertidos = carritosRows.filter((r) => r.convertido && (r.item_count || 0) > 0).length;

  return json({
    generado_en: ahoraIso(),
    metricas: {
      cuentas_total: cuentas.length,
      cuentas_con_compra: cuentasConCompra.length,
      cuentas_sin_compra: cuentas.length - cuentasConCompra.length,
      cuentas_sin_ningun_pedido: cuentas.filter((c) => c.pedidos_total === 0).length,
      invitados_total: invitados.length,
      invitados_con_compra: invitados.filter((c) => c.pedidos_pagados > 0).length,
      ingresos_cuenta: ingresosCuenta,
      pedidos_cuenta: pedidosCuenta,
      ingresos_invitado: ingresosInvitado,
      pedidos_invitado: pedidosInvitado,
      ticket_promedio_cuenta: pedidosCuenta ? Math.round(ingresosCuenta / pedidosCuenta) : 0,
      ticket_promedio_invitado: pedidosInvitado ? Math.round(ingresosInvitado / pedidosInvitado) : 0,
      clientes_con_compra_total: clientesConCompra.length,
      tasa_conversion_cuentas: cuentas.length ? Math.round((cuentasConCompra.length / cuentas.length) * 100) : 0,
      ingresos_totales: ingresosTotales,
      pedidos_pagados_total: pedidosPagadosTotal,
      ticket_promedio_global: pedidosPagadosTotal ? Math.round(ingresosTotales / pedidosPagadosTotal) : 0,
      clientes_recurrentes: clientesArr.filter((c) => c.pedidos_pagados >= 2).length,
      carritos_abandonados_total: carritosAbandonados.length,
      carritos_seguimiento_total: totalCarritos,
      tasa_conversion_carritos: totalCarritos > 0 ? Math.round((carritosConvertidos / totalCarritos) * 100) : 0,
      sugerencias: resumenSugerencias(pedidosRows),
      top_productos: [...acumularVentas(pedidosRows as any).values()].sort((a, b) => b.unidades - a.unidades).slice(0, 15),
      ingresos_por_mes: [...ingresosPorMes.entries()]
        .map(([mes, v]) => ({ mes, ...v }))
        .sort((a, b) => a.mes.localeCompare(b.mes))
        .slice(-12),
    },
    clientes: clientesArr,
    carritos_abandonados: carritosAbandonados,
  });
}
