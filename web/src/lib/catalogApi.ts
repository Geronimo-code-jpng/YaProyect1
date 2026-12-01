import { ENV } from "../config/env";
import type { Product } from "../types";

const BASE = ENV.CATALOG_API_URL;

async function api(path: string, options?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: options?.body instanceof FormData
      ? options?.headers
      : { "Content-Type": "application/json", ...options?.headers },
  });
  if (!res.ok) throw new Error(`Error en ${path}`);
  return res.json();
}

// --- Catálogo (lectura pública) ---

export async function fetchProductos(): Promise<Product[]> {
  return api("/api/productos");
}

// Para las secciones del inicio y el buscador, que piden la lista a la vez:
// un solo pedido y se reusa 30 segundos (antes eran 5 pedidos iguales al abrir).
let compartido: { cuando: number; pedido: Promise<Product[]> } | null = null;
export function fetchProductosCompartido(): Promise<Product[]> {
  if (!compartido || Date.now() - compartido.cuando > 30_000) {
    const pedido = fetchProductos();
    compartido = { cuando: Date.now(), pedido };
    pedido.catch(() => { if (compartido?.pedido === pedido) compartido = null; });
  }
  return compartido.pedido;
}

export async function fetchProductoById(id: number | string): Promise<Product | null> {
  return api(`/api/productos/${id}`);
}

export async function fetchCategorias(): Promise<{ id: string; categoria: string }[]> {
  return api("/api/categorias");
}

export interface Configuracion {
  id: number;
  precio_envio: number;
  banco: string;
  titular: string;
  alias: string;
  cbu: string;
  promo_envio_desde: string | null;
  promo_envio_hasta: string | null;
}

export async function fetchConfiguracion(): Promise<Configuracion | null> {
  return api("/api/configuracion");
}

export async function updateConfiguracion(data: Partial<Configuracion>): Promise<Configuracion> {
  return api("/api/configuracion", { method: "PATCH", body: JSON.stringify(data) });
}

// --- Auth ---

export interface AuthResult {
  success: boolean;
  user?: {
    id: string;
    email: string;
    nombre: string;
    rol: string;
    telefono: string;
    direccion: string | null;
    tipo_cliente: string;
  };
  error?: string;
}

export async function apiLogin(email: string, password: string): Promise<AuthResult> {
  return api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function sendRecoveryEmail(email: string): Promise<{ success: boolean; error?: string }> {
  return api("/api/auth/send-recovery-email", { method: "POST", body: JSON.stringify({ email }) });
}

export async function verifyResetToken(token: string, email: string): Promise<{ success: boolean; email?: string; error?: string }> {
  return api("/api/auth/verify-reset-token", { method: "POST", body: JSON.stringify({ token, email }) });
}

export async function resetPassword(token: string, newPassword: string): Promise<{ success: boolean; error?: string }> {
  return api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, newPassword }) });
}

export async function apiRegister(data: {
  email: string;
  password: string;
  nombre: string;
  telefono: string;
  direccion?: string;
  tipo_cliente?: string;
}): Promise<AuthResult> {
  return api("/api/auth/register", { method: "POST", body: JSON.stringify(data) });
}

// --- Perfiles ---

export async function fetchPerfilByEmail(email: string): Promise<any | null> {
  return api(`/api/perfiles?email=${encodeURIComponent(email)}`);
}

export async function fetchPerfilById(id: string): Promise<any | null> {
  return api(`/api/perfiles/${id}`);
}

export async function updatePerfil(id: string, data: Record<string, unknown>): Promise<any> {
  return api(`/api/perfiles/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

// --- Pedidos ---

export async function createPedido(data: Record<string, unknown>): Promise<any> {
  // Sin api(): el 409 de la promo trae un mensaje para mostrarle al cliente
  const res = await fetch(`${BASE}/api/pedidos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || "Error en /api/pedidos");
  return json;
}

export type PromoEnvio =
  | { activa: false }
  | { activa: true; desde: string; hasta: string; sellos: number; meta: number; gratis: boolean };

export async function fetchPromoEnvio(userId?: string | null): Promise<PromoEnvio> {
  const q = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  return api(`/api/promo-envio${q}`);
}

export async function fetchPedidosByUserId(userId: string): Promise<any[]> {
  return api(`/api/pedidos?user_id=${encodeURIComponent(userId)}`);
}

export async function fetchPedidoById(id: number | string): Promise<any | null> {
  return api(`/api/pedidos/${id}`);
}

export async function fetchPedidosAdmin(signal?: AbortSignal): Promise<any[]> {
  return api("/api/admin/pedidos", signal ? { signal } : undefined);
}

// --- Actividad de carrito / analítica de clientes ---

// Best-effort: espeja el carrito del navegador para métricas del admin. Nunca
// tira el flujo del usuario si falla, y usa keepalive para sobrevivir a una
// navegación inmediata.
export async function trackCartActivity(data: Record<string, unknown>): Promise<void> {
  try {
    await fetch(`${BASE}/api/carrito-actividad`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      keepalive: true,
    });
  } catch {
    /* ignorar: es solo telemetría */
  }
}

export async function markCartConverted(sessionId: string): Promise<void> {
  try {
    await fetch(`${BASE}/api/carrito-actividad/convertir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
      keepalive: true,
    });
  } catch {
    /* ignorar */
  }
}

export async function fetchClientesAdmin(): Promise<any> {
  return api("/api/admin/clientes");
}

// Recordatorio "todavía no compraste".
export async function enviarRecordatorioSinCompra(
  email: string,
  nombre?: string | null,
): Promise<{ success: boolean; error?: string }> {
  return api("/api/admin/recordatorio-sin-compra", {
    method: "POST",
    body: JSON.stringify({ email, nombre }),
  });
}

// Recordatorio de carrito abandonado. El server relee el carrito por session_id.
export async function enviarRecordatorioCarritoAbandonado(
  sessionId: string,
): Promise<{ success: boolean; error?: string }> {
  return api("/api/admin/recordatorio-carrito-abandonado", {
    method: "POST",
    body: JSON.stringify({ session_id: sessionId }),
  });
}

// --- Admin: productos / categorías / imágenes ---

// Igual que fetchProductos() pero además trae unidades_vendidas / ingresos_generados
// reales (pedidos pagados). Sin caché de CDN: solo lo usa el panel.
export async function fetchProductosAdmin(): Promise<Product[]> {
  return api("/api/admin/productos");
}

// Solo se editan la foto, "más vendido", "oferta express" y el precio tachado
// (Oferta): lo demás lo maneja el sistema del negocio. No hay alta ni baja de
// productos desde la página.
export async function updateProductoAdmin(id: number | string, data: Record<string, unknown>): Promise<Product> {
  return api(`/api/admin/productos/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export async function uploadProductoImage(id: number | string, file: File): Promise<{ success: boolean; imageUrl?: string; error?: string }> {
  const formData = new FormData();
  formData.append("file", await achicar(file));
  return api(`/api/admin/productos/${id}/image`, { method: "POST", body: formData });
}

// La API (Lambda) acepta hasta 6 MB por pedido y una foto de celular puede
// pesar más: se baja a 1800 px en JPEG antes de subirla. El servidor después
// la deja en WebP de 900 px, así que no se pierde nada que se vea.
async function achicar(file: File): Promise<Blob> {
  const MAX = 1800;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const escala = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
    return blob ?? file;
  } catch {
    return file; // formato que el navegador no abre: que lo intente el servidor
  }
}

export async function createCategoriaAdmin(categoria: string): Promise<{ success: boolean; categoria?: any; error?: string }> {
  return api("/api/admin/categorias", { method: "POST", body: JSON.stringify({ categoria }) });
}

export async function deleteCategoriaAdmin(id: string): Promise<{ success: boolean }> {
  return api(`/api/admin/categorias/${id}`, { method: "DELETE" });
}
