"use client";

import clsx from "clsx";
import { RefreshCw } from "lucide-react";

// La animación del botón dura al menos esto aunque la respuesta llegue antes,
// para que se note que recargó.
export const MIN_SPIN_MS = 600;

// Espera lo que falte para completar MIN_SPIN_MS desde `desde` (Date.now()).
export async function esperarMinimo(desde: number, ms = MIN_SPIN_MS) {
  const falta = ms - (Date.now() - desde);
  if (falta > 0) await new Promise((r) => setTimeout(r, falta));
}

interface RefreshButtonProps {
  refreshing: boolean;
  onClick: () => void;
  label?: string;
  // Hora de la última carga: se muestra al lado del botón (no en celular)
  updatedAt?: Date | null;
  loadingText?: string;
  // En celular deja solo el ícono
  compact?: boolean;
}

export default function RefreshButton({
  refreshing,
  onClick,
  label = "Actualizar",
  updatedAt,
  loadingText = "Buscando cambios…",
  compact = false,
}: RefreshButtonProps) {
  return (
    <div className="flex items-center gap-3">
      {updatedAt && (
        <span className="hidden sm:inline text-xs text-gray-400 font-medium">
          {refreshing
            ? loadingText
            : `Actualizado ${updatedAt.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}`}
        </span>
      )}
      <button
        type="button"
        onClick={onClick}
        disabled={refreshing}
        aria-busy={refreshing}
        aria-label={compact ? label : undefined}
        className={clsx(
          "group inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold",
          "transition-all duration-200 cursor-pointer active:scale-95",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-1",
          refreshing
            ? "border-brand/40 bg-brand/10 text-brand cursor-wait"
            : "border-gray-200 bg-gray-100 text-gray-800 hover:bg-gray-200 hover:border-gray-300 hover:shadow-sm",
        )}
      >
        <RefreshCw
          size={14}
          className={clsx(
            "motion-safe:transition-transform motion-safe:duration-500",
            refreshing ? "motion-safe:animate-spin" : "motion-safe:group-hover:rotate-180",
          )}
        />
        <span className={clsx(compact && "hidden sm:inline")}>
          {refreshing ? "Actualizando…" : label}
        </span>
      </button>
    </div>
  );
}
