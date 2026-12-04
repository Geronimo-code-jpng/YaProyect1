"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPedidosAdmin } from "../../../lib/catalogApi";
import { parseCarrito } from "../lib";
import { esperarMinimo } from "../../ui";
import type { AdminOrder } from "./types";

type ToastType = "success" | "error" | "info";

interface Options {
  showToast: (message: string, type?: ToastType) => void;
}

// Los pedidos los lee y maneja el sistema del negocio; el panel solo los
// muestra. Alcanza con traerlos cada 5 minutos (y el botón "Actualizar" para
// verlos al instante), así no se le pega a la base de más.
const REFRESH_MS = 5 * 60_000;


type RawOrder = Record<string, unknown> & {
  carrito?: unknown;
  total?: unknown;
  nombre_cliente?: string;
  nombre?: string;
  telefono?: string;
  direccion?: string;
  metodo?: string;
  metodo_entrega?: string;
  fuente?: string;
};

function normalize(row: RawOrder): AdminOrder {
  return {
    ...(row as unknown as AdminOrder),
    carrito: parseCarrito(row.carrito),
    total: Number(row.total) || 0,
    nombre_cliente: row.nombre_cliente || row.nombre || "Sin nombre",
    telefono: row.telefono || "",
    direccion: row.direccion || "",
    metodo: row.metodo || row.metodo_entrega || "envio",
    fuente: row.fuente || "manual",
  };
}

// Solo lectura: los pedidos los acepta, rechaza, corrige y cobra el sistema del
// negocio. El panel los trae y los muestra, con lo que el sistema le contó
// (sistema_estado, sistema_numero, sistema_motivo).
export function useAdminOrders({ showToast }: Options) {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const inFlight = useRef(false);
  const seq = useRef(0);

  // silent: la actualización automática, que no muestra nada ni avisa errores.
  // manual: la del botón, que anima, muestra la barra de carga y avisa al terminar.
  const refresh = useCallback(
    async (opts?: { silent?: boolean; manual?: boolean }) => {
      if (inFlight.current && opts?.silent) return;
      inFlight.current = true;
      const mySeq = ++seq.current;
      if (opts?.manual) setRefreshing(true);
      const started = Date.now();
      try {
        const rows = await fetchPedidosAdmin();
        if (mySeq !== seq.current) return; // ya llegó una respuesta más nueva
        setOrders((rows || []).map(normalize));
        setError(null);
        setUpdatedAt(new Date());
        if (opts?.manual) showToast("Pedidos actualizados", "success");
      } catch (err) {
        console.error("Error cargando pedidos:", err);
        if (!opts?.silent) setError("No se pudieron cargar los pedidos.");
        if (opts?.manual) showToast("No se pudieron actualizar los pedidos", "error");
      } finally {
        if (mySeq === seq.current) {
          inFlight.current = false;
          setLoading(false);
          if (opts?.manual) {
            await esperarMinimo(started);
            setRefreshing(false);
          }
        }
      }
    },
    [showToast],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Actualización automática: se pausa con la pestaña oculta.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") refresh({ silent: true });
    };
    const id = setInterval(tick, REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  return { orders, loading, refreshing, error, updatedAt, refresh };
}
