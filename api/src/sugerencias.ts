// "¿Te olvidaste de algo?": los productos que el cliente sumó desde la
// sugerencia de abajo de "Enviar pedido" viajan con el pedido en `sugeridos`,
// aparte del carrito (el sistema del negocio puede reescribir el carrito si
// modifica el pedido). Acá se limpian al guardar y se suman para el admin.
//
// Lo que cuenta como venta es lo que quedó en el carrito final: si el sistema
// sacó el producto o le cambió la cantidad, vale lo último.

export type OrigenSugerencia = "sugerencia-recompra" | "sugerencia-mas-vendido";
const ORIGENES = new Set<string>(["sugerencia-recompra", "sugerencia-mas-vendido"]);

export type Sugerido = {
  Id: number | string;
  nombre: string;
  tipo: string;
  cantidad: number;
  subtotal: number;
  origen: OrigenSugerencia;
};

// Estados como en adminClientes: "pagado" es venta; los muertos no suman nada
const PAGADO = "pagado";
const MUERTOS = new Set(["rechazado", "cancelado", "vencido"]);

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Lo que manda el navegador, con forma y tamaño controlados. null si no vino. */
export function limpiarSugeridos(valor: unknown): Sugerido[] | null {
  if (!Array.isArray(valor)) return null;
  return valor
    .filter((s) => s && typeof s === "object" && ORIGENES.has(s.origen) && s.Id != null)
    .slice(0, 20)
    .map((s) => ({
      Id: typeof s.Id === "number" ? s.Id : String(s.Id).slice(0, 40),
      nombre: String(s.nombre || "Producto").slice(0, 200),
      tipo: s.tipo === "Unidad" ? "Unidad" : "Bulto",
      cantidad: Math.max(0, Math.round(num(s.cantidad))),
      subtotal: Math.max(0, Math.round(num(s.subtotal))),
      origen: s.origen,
    }));
}

type Renglon = { Id?: number | string; tipo?: string; cantidad?: number; precio?: number; precio_unitario?: number; subtotal?: number };
export type PedidoSugerencias = {
  estado?: string | null;
  total?: unknown;
  created_at?: string | null;
  carrito?: unknown;
  sugeridos?: unknown;
};

function leerCarrito(raw: unknown): Renglon[] | null {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? p : null;
    } catch {
      return null;
    }
  }
  return null;
}

const clave = (id: unknown, tipo: unknown) => `${String(id)}|${tipo === "Unidad" ? "Unidad" : "Bulto"}`;

/** Cantidad y plata de cada sugerido según el carrito final del pedido. */
function comoQuedo(ped: PedidoSugerencias, sugeridos: Sugerido[]) {
  const carrito = leerCarrito(ped.carrito);
  // Sin carrito legible: lo que se mandó
  if (!carrito) return sugeridos.map((s) => ({ s, cantidad: s.cantidad, subtotal: s.subtotal }));
  const final = new Map<string, Renglon>();
  for (const r of carrito) final.set(clave(r.Id, r.tipo), r);
  return sugeridos.map((s) => {
    const r = final.get(clave(s.Id, s.tipo));
    const cantidad = r ? Math.max(0, num(r.cantidad)) : 0;
    const precio = r ? num(r.precio_unitario ?? r.precio) : 0;
    const subtotal = r ? num(r.subtotal ?? precio * cantidad) : 0;
    return { s, cantidad, subtotal };
  });
}

type Suma = { pedidos: number; unidades: number; ventas: number };
const suma = (): Suma => ({ pedidos: 0, unidades: 0, ventas: 0 });

/**
 * Lo que vendió "¿Te olvidaste de algo?". Solo mira pedidos hechos desde que
 * existe el dato (los que traen `sugeridos`, aunque sea vacío): así el
 * porcentaje compara contra los pedidos que pudieron usarla.
 */
export function resumenSugerencias(pedidos: readonly PedidoSugerencias[]) {
  let desde: string | null = null;
  let pedidosPagados = 0;
  let ingresosPagados = 0;
  const pagado = suma();
  const pendiente = suma();
  const porOrigen: Record<OrigenSugerencia, Suma> = {
    "sugerencia-recompra": suma(),
    "sugerencia-mas-vendido": suma(),
  };
  const productos = new Map<string, { Id: number | string; nombre: string; veces: number; unidades: number; ventas: number }>();
  const porMes = new Map<string, { ventas: number; pedidos: number }>();

  for (const ped of pedidos) {
    const sugeridos = limpiarSugeridos(ped.sugeridos);
    if (!sugeridos) continue; // pedido de antes de medir
    const estado = ped.estado || "pendiente";
    if (MUERTOS.has(estado)) continue;
    const fecha = ped.created_at ?? null;
    if (fecha && (!desde || fecha < desde)) desde = fecha;
    const esPagado = estado === PAGADO;
    if (esPagado) {
      pedidosPagados += 1;
      ingresosPagados += num(ped.total);
    }

    const quedaron = comoQuedo(ped, sugeridos).filter((q) => q.cantidad > 0);
    if (!quedaron.length) continue;

    const destino = esPagado ? pagado : pendiente;
    destino.pedidos += 1;
    const origenesDelPedido = new Set<OrigenSugerencia>();
    let ventasDelPedido = 0;
    for (const { s, cantidad, subtotal } of quedaron) {
      destino.unidades += cantidad;
      destino.ventas += subtotal;
      if (!esPagado) continue;
      ventasDelPedido += subtotal;
      const o = porOrigen[s.origen];
      o.unidades += cantidad;
      o.ventas += subtotal;
      origenesDelPedido.add(s.origen);
      const k = String(s.Id);
      const p = productos.get(k) || { Id: s.Id, nombre: s.nombre, veces: 0, unidades: 0, ventas: 0 };
      p.veces += 1;
      p.unidades += cantidad;
      p.ventas += subtotal;
      productos.set(k, p);
    }
    if (esPagado) {
      for (const o of origenesDelPedido) porOrigen[o].pedidos += 1;
      const mes = (fecha || "").slice(0, 7);
      if (mes) {
        const m = porMes.get(mes) || { ventas: 0, pedidos: 0 };
        m.ventas += ventasDelPedido;
        m.pedidos += 1;
        porMes.set(mes, m);
      }
    }
  }

  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
  return {
    desde,
    pedidos_pagados: pedidosPagados,
    pedidos_con_sugerido: pagado.pedidos,
    unidades: pagado.unidades,
    ventas: Math.round(pagado.ventas),
    /** % de los pedidos pagados (desde que se mide) que sumaron algo de la sugerencia */
    tasa_pedidos: pct(pagado.pedidos, pedidosPagados),
    /** % de la plata de esos pedidos que vino de la sugerencia */
    parte_de_ingresos: pct(pagado.ventas, ingresosPagados),
    pendiente: { pedidos: pendiente.pedidos, unidades: pendiente.unidades, ventas: Math.round(pendiente.ventas) },
    por_origen: {
      recompra: { ...porOrigen["sugerencia-recompra"], ventas: Math.round(porOrigen["sugerencia-recompra"].ventas) },
      mas_vendido: { ...porOrigen["sugerencia-mas-vendido"], ventas: Math.round(porOrigen["sugerencia-mas-vendido"].ventas) },
    },
    productos: [...productos.values()]
      .map((p) => ({ ...p, ventas: Math.round(p.ventas) }))
      .sort((a, b) => b.ventas - a.ventas)
      .slice(0, 10),
    por_mes: [...porMes.entries()]
      .map(([mes, v]) => ({ mes, pedidos: v.pedidos, ventas: Math.round(v.ventas) }))
      .sort((a, b) => a.mes.localeCompare(b.mes))
      .slice(-12),
  };
}

export type ResumenSugerencias = ReturnType<typeof resumenSugerencias>;
