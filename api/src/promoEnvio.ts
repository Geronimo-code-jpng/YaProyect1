import { T, obtener, consultar } from "./db";

// Promo de sellos: cada pedido con envío COBRADO (hecho entre las fechas de la
// promo) suma un sello. Con 5 sellos, el próximo pedido con envío va gratis y
// la tarjeta vuelve a 0. El pedido gratis no suma sello.
//
// No se guarda un contador: se cuenta cada vez desde los pedidos. Así, si el
// pedido gratis se rechaza o se cancela, el envío gratis vuelve solo, y un
// pedido suma recién cuando el sistema del negocio lo marca cobrado ("pagado").
export const SELLOS_META = 5;
// Argentina no tiene horario de verano: siempre UTC-3.
const inicioDelDia = (fecha: string) => new Date(`${fecha}T00:00:00-03:00`).toISOString();
const hoyEnArgentina = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const diaSiguiente = (fecha: string) =>
  new Date(Date.parse(`${fecha}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);

export type PromoEnvio =
  | { activa: false }
  | { activa: true; desde: string; hasta: string; sellos: number; meta: number; gratis: boolean };

export async function promoEnvio(userId: string | null | undefined): Promise<PromoEnvio> {
  const cfg = await obtener(T.configuracion, { id: 1 });
  const desde: string | null = cfg?.promo_envio_desde ?? null;
  const hasta: string | null = cfg?.promo_envio_hasta ?? null;
  const hoy = hoyEnArgentina();
  if (!desde || !hasta || hoy < desde || hoy > hasta) return { activa: false };

  let cobrados = 0;
  let usados = 0;
  if (userId) {
    const pedidos = await consultar({
      TableName: T.pedidos,
      IndexName: "por_usuario",
      KeyConditionExpression: "user_id = :u",
      ExpressionAttributeValues: { ":u": userId },
    });
    const ini = inicioDelDia(desde);
    const fin = inicioDelDia(diaSiguiente(hasta));
    for (const p of pedidos) {
      if (p.fuente !== "web" || p.metodo !== "envio") continue;
      if (!p.created_at || p.created_at < ini || p.created_at >= fin) continue;
      if (p.estado === "pagado" && !p.envio_gratis) cobrados++;
      if (p.envio_gratis && !["rechazado", "cancelado", "vencido"].includes(p.estado)) usados++;
    }
  }

  const avance = Math.max(0, cobrados - SELLOS_META * usados);
  return {
    activa: true,
    desde,
    hasta,
    sellos: Math.min(avance, SELLOS_META),
    meta: SELLOS_META,
    gratis: avance >= SELLOS_META,
  };
}
