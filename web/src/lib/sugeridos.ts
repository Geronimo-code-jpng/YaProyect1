// Productos que entraron al carrito desde "¿Te olvidaste de algo?" (debajo de
// "Enviar pedido"). Cada renglón guarda de dónde vino en `origen` y, al enviar
// el pedido, la lista va aparte del carrito (el sistema del negocio puede
// reescribir el carrito si modifica el pedido). El admin la suma en Clientes.

export type OrigenSugerencia = "sugerencia-recompra" | "sugerencia-mas-vendido";

export type Sugerido = {
  Id: number | string;
  nombre: string;
  tipo: string;
  cantidad: number;
  subtotal: number;
  origen: OrigenSugerencia;
};

type Renglon = {
  Id: number | string;
  nombre?: string;
  tipo?: string;
  cantidad: number;
  precio: number;
  origen?: string;
};

export const esSugerencia = (origen?: string): origen is OrigenSugerencia =>
  origen === "sugerencia-recompra" || origen === "sugerencia-mas-vendido";

/** Lo del carrito que vino de la sugerencia, para mandar con el pedido. */
export const sugeridosDelCarrito = (cart: Renglon[]): Sugerido[] =>
  cart
    .filter((i) => esSugerencia(i.origen) && i.cantidad > 0)
    .map((i) => ({
      Id: i.Id,
      nombre: i.nombre || "Producto",
      tipo: i.tipo || "Bulto",
      cantidad: i.cantidad,
      subtotal: i.precio * i.cantidad,
      origen: i.origen as OrigenSugerencia,
    }));
