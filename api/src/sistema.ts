import { timingSafeEqual } from "node:crypto";
import { T, obtener, todos, consultar, actualizar, ahoraIso } from "./db";
import { json } from "./http";

// Lo que usa el sistema del negocio (Mostrador) para hablar con la tienda.
// Antes se conectaba directo a Postgres con un usuario propio; ahora pasa por
// acá, con el token del header x-sistema-token. Cada respuesta trae
// { rows, filas } como el driver de antes, así el sistema cambia lo mínimo.
//
// Reglas que se mantienen:
//   - el sistema solo escribe sus columnas (ver COLUMNAS_PRODUCTO); las de la
//     tienda (Imagen, Oferta, mas_vendido…) no las toca nunca.
//   - un UPDATE que no encuentra la fila devuelve filas = 0, no un error.

export function autorizado(r: Request): boolean {
  const esperado = process.env.SISTEMA_TOKEN ?? "";
  const llega = r.headers.get("x-sistema-token") ?? "";
  const a = Buffer.from(llega);
  const b = Buffer.from(esperado);
  return esperado.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}

const COLUMNAS_PRODUCTO = new Set([
  "nombre", "nombre_unidad", "precio", "precio_unidad", "quantity", "tiene_unidad", "solo_bulto",
  "Categoria", "subcategoria", "stock_actual", "stock_unidades", "Stock", "publicado",
  "precios_cantidad", "precios_cantidad_unidad",
]);
const COLUMNAS_PEDIDO = new Set(["estado", "sistema_estado", "sistema_numero", "sistema_motivo", "pagado_manualmente", "carrito", "total"]);

const CAMPOS_PRODUCTO_LECTURA = [
  "Id", "nombre", "nombre_unidad", "precio", "precio_unidad", "quantity", "tiene_unidad", "solo_bulto",
  "Categoria", "subcategoria", "stock_actual", "stock_unidades", "Stock", "publicado",
  "precios_cantidad", "precios_cantidad_unidad",
];
const CAMPOS_PEDIDO_NUEVO = [
  "id", "nombre_cliente", "telefono", "metodo", "direccion", "horario", "notas", "total", "carrito",
  "estado", "created_at", "metodo_pago", "descuento_aplicado", "fuente", "recargo", "envio_gratis",
];
const CAMPOS_PEDIDO_VERIFICAR = [
  "id", "estado", "carrito", "total", "pagado_manualmente", "sistema_recibido_en",
  "sistema_estado", "sistema_numero", "sistema_motivo",
];

const elegir = (fila: Record<string, any>, campos: string[]) =>
  Object.fromEntries(campos.map((c) => [c, fila[c] ?? null]));
const filas = (rows: unknown[]) => json({ rows, filas: rows.length });
const solo = (valores: Record<string, unknown>, permitidas: Set<string>) => {
  const fuera = Object.keys(valores).filter((k) => !permitidas.has(k));
  if (fuera.length) throw Object.assign(new Error(`Columnas que el sistema no puede escribir: ${fuera.join(", ")}`), { code: "42501" });
  return valores;
};

// Los pedidos web que el sistema todavía no vio, o con id mayor al último que
// tiene: el lector los pide cada minuto.
export async function pedidosNuevos(r: Request) {
  const { desde = 0 } = (await r.json().catch(() => ({}))) as { desde?: number };
  const [sinRecibir, posteriores] = await Promise.all([
    consultar({
      TableName: T.pedidos,
      IndexName: "pendientes_sistema",
      KeyConditionExpression: "sin_recibir = :uno",
      ExpressionAttributeValues: { ":uno": "1" },
    }),
    consultar({
      TableName: T.pedidos,
      IndexName: "por_fuente",
      KeyConditionExpression: "fuente = :web AND id > :desde",
      ExpressionAttributeValues: { ":web": "web", ":desde": Number(desde) || 0 },
    }),
  ]);
  const porId = new Map([...sinRecibir, ...posteriores].map((p) => [p.id, p]));
  const rows = [...porId.values()]
    .filter((p) => p.fuente === "web" && ["pendiente", "configurado"].includes(p.estado))
    .sort((a, b) => a.id - b.id)
    .slice(0, 50)
    .map((p) => elegir(p, CAMPOS_PEDIDO_NUEVO));
  return filas(rows);
}

// Productos de la página (todos, o los de `ids`), con si tienen foto.
export async function productos(r: Request) {
  const { ids } = (await r.json().catch(() => ({}))) as { ids?: number[] };
  const quiero = ids ? new Set(ids.map(Number)) : null;
  const rows = (await todos(T.productos))
    .filter((p) => !quiero || quiero.has(Number(p.Id)))
    .sort((a, b) => a.Id - b.Id)
    .map((p) => ({ ...elegir(p, CAMPOS_PRODUCTO_LECTURA), tiene_foto: !!p.Imagen }));
  return filas(rows);
}

// Lo mínimo de cada pedido para que el verificador compruebe que quedó bien.
export async function pedidos(r: Request) {
  const { ids = [] } = (await r.json().catch(() => ({}))) as { ids?: number[] };
  const encontrados = await Promise.all(ids.map((id) => obtener(T.pedidos, { id: Number(id) })));
  return filas(encontrados.filter(Boolean).map((p) => elegir(p!, CAMPOS_PEDIDO_VERIFICAR)));
}

export async function idsAnteriores() {
  const rows = (await todos(T.idsAnteriores))
    .filter((f) => f.id_sistema != null)
    .map((f) => ({ id_sistema: f.id_sistema, nombre: f.nombre ?? null }));
  return filas(rows);
}

// ----------------------------------------------------------------- Lote ----
// Lo que manda el enviador: hasta 40 cambios. Cada uno es idempotente (deja la
// fila como el sistema dice), así que si algo falla a mitad de camino el
// sistema puede mandar el lote de nuevo, o de a uno, sin romper nada.
type Op =
  | { op: "producto"; accion: "publicar" | "actualizar" | "ocultar"; Id: number; valores?: Record<string, unknown> }
  | {
      op: "pedido"; id: number; valores: Record<string, unknown>;
      recibido_en: string; fecha_pago?: string | null; fecha_modificacion: string;
    };

async function aplicar(o: Op): Promise<{ rows: unknown[]; filas: number }> {
  const ahora = ahoraIso();
  let fila: Record<string, any> | null;

  if (o.op === "producto") {
    const clave = { Id: Number(o.Id) };
    if (o.accion === "ocultar") {
      fila = await actualizar(T.productos, clave, { publicado: false, sistema_actualizado_en: ahora });
    } else if (o.accion === "publicar") {
      fila = await actualizar(T.productos, clave, { ...solo(o.valores ?? {}, COLUMNAS_PRODUCTO), sistema_actualizado_en: ahora }, { existente: false });
    } else if (o.accion === "actualizar") {
      const { publicado: _p, ...valores } = solo(o.valores ?? {}, COLUMNAS_PRODUCTO);
      fila = await actualizar(T.productos, clave, { ...valores, sistema_actualizado_en: ahora });
    } else {
      throw Object.assign(new Error(`Acción desconocida: ${(o as any).accion}`), { code: "TRADUCCION" });
    }
    return fila ? { rows: [{ publicado: fila.publicado }], filas: 1 } : { rows: [], filas: 0 };
  }

  if (o.op === "pedido") {
    const actual = await obtener(T.pedidos, { id: Number(o.id) });
    if (!actual) return { rows: [], filas: 0 };
    fila = await actualizar(T.pedidos, { id: Number(o.id) }, {
      ...solo(o.valores ?? {}, COLUMNAS_PEDIDO),
      // Que la página sepa que llegó, una sola vez
      sistema_recibido_en: actual.sistema_recibido_en ?? o.recibido_en,
      fecha_pago: o.fecha_pago ? actual.fecha_pago ?? o.fecha_pago : undefined,
      fecha_modificacion: o.fecha_modificacion,
      modificado_por: "sistema",
    }, { quitar: ["sin_recibir"] });
    return fila ? { rows: [], filas: 1 } : { rows: [], filas: 0 };
  }

  throw Object.assign(new Error(`Operación desconocida: ${(o as any).op}`), { code: "TRADUCCION" });
}

export async function lote(r: Request) {
  const { ops } = (await r.json().catch(() => ({}))) as { ops?: Op[] };
  if (!Array.isArray(ops) || ops.length > 100) return json({ error: "Lote inválido", code: "22000" }, 400);
  try {
    const resultados = [];
    for (const o of ops) resultados.push(await aplicar(o));
    return json({ resultados });
  } catch (e) {
    const err = e as Error & { code?: string };
    if (err.code) return json({ error: err.message, code: err.code }, 400);
    throw e;
  }
}
