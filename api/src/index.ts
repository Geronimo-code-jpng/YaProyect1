import { aRequest, deResponse, json, type EventoUrl } from "./http";
import * as t from "./tienda";
import * as s from "./sistema";

// Toda la API en una sola Lambda, detrás de CloudFront en /api/*.
type Handler = (r: Request, p: Record<string, string>) => Promise<Response>;

const rutas: [string, string, Handler][] = [
  ["GET", "/api/productos", t.productos],
  ["GET", "/api/productos/ranking", t.ranking],
  ["GET", "/api/productos/:id", t.producto],
  ["GET", "/api/ofertas-aleatorias", t.ofertasAleatorias],
  ["GET", "/api/categorias", t.categorias],
  ["GET", "/api/configuracion", t.configuracion],
  ["PATCH", "/api/configuracion", t.configuracionEditar],
  ["GET", "/api/promo-envio", t.promoEnvioRuta],

  ["GET", "/api/pedidos", t.pedidosListar],
  ["POST", "/api/pedidos", t.pedidoCrear],
  ["POST", "/api/pedidos/cleanup-expired", t.pedidoNoSeEdita],
  ["GET", "/api/pedidos/:id", t.pedido],
  ["PATCH", "/api/pedidos/:id", t.pedidoNoSeEdita],

  ["POST", "/api/carrito-actividad", t.carritoActividad],
  ["POST", "/api/carrito-actividad/convertir", t.carritoConvertir],

  ["GET", "/api/perfiles", t.perfilPorEmail],
  ["GET", "/api/perfiles/:id", t.perfil],
  ["PATCH", "/api/perfiles/:id", t.perfilEditar],

  ["POST", "/api/auth/login", t.login],
  ["POST", "/api/auth/register", t.registro],
  ["POST", "/api/auth/send-recovery-email", t.enviarRecuperacion],
  ["POST", "/api/auth/verify-reset-token", t.verificarToken],
  ["POST", "/api/auth/reset-password", t.cambiarClave],
  ["GET", "/api/auth/oauth/:provider", t.oauthInicio],
  ["GET", "/api/auth/oauth/:provider/callback", t.oauthVuelta],

  ["GET", "/api/admin/pedidos", t.adminPedidos],
  ["GET", "/api/admin/clientes", t.adminClientes],
  ["GET", "/api/admin/productos", t.adminProductos],
  ["PATCH", "/api/admin/productos/:id", t.adminProductoEditar],
  ["POST", "/api/admin/productos/:id/image", t.adminProductoFoto],
  ["POST", "/api/admin/categorias", t.adminCategoriaCrear],
  ["DELETE", "/api/admin/categorias/:id", t.adminCategoriaBorrar],
  ["POST", "/api/admin/recordatorio-sin-compra", t.recordatorioSinCompra],
  ["GET", "/api/admin/recordatorio-sin-compra", t.recordatorioSinCompraVista],
  ["POST", "/api/admin/recordatorio-carrito-abandonado", t.recordatorioCarrito],
  ["GET", "/api/admin/recordatorio-carrito-abandonado", t.recordatorioCarritoVista],

  ["POST", "/api/sistema/pedidos-nuevos", s.pedidosNuevos],
  ["POST", "/api/sistema/productos", s.productos],
  ["POST", "/api/sistema/pedidos", s.pedidos],
  ["POST", "/api/sistema/ids-anteriores", s.idsAnteriores],
  ["POST", "/api/sistema/lote", s.lote],
];

const compiladas = rutas.map(([metodo, patron, h]) => {
  const nombres: string[] = [];
  const re = new RegExp(`^${patron.replace(/:(\w+)/g, (_, n) => (nombres.push(n), "([^/]+)"))}/?$`);
  return { metodo, re, nombres, h };
});

export async function despachar(r: Request): Promise<Response> {
  const { pathname } = new URL(r.url);
  if (pathname.startsWith("/api/sistema/") && !s.autorizado(r)) return json({ error: "Token inválido" }, 401);

  let pathExiste = false;
  for (const { metodo, re, nombres, h } of compiladas) {
    const m = re.exec(pathname);
    if (!m) continue;
    pathExiste = true;
    if (metodo !== r.method) continue;
    const params = Object.fromEntries(nombres.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    return h(r, params);
  }
  return json({ error: pathExiste ? "Método no permitido" : "No existe" }, pathExiste ? 405 : 404);
}

export async function handler(evento: EventoUrl) {
  try {
    return await deResponse(await despachar(aRequest(evento)));
  } catch (e) {
    console.error(e);
    return deResponse(json({ error: "Error en el servidor" }, 500));
  }
}
