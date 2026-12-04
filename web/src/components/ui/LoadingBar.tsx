"use client";

import clsx from "clsx";

// Barra naranja indeterminada para mostrar que una lista se está actualizando.
export default function LoadingBar({ active, label = "Actualizando" }: { active: boolean; label?: string }) {
  return (
    <div
      className={clsx(
        "relative h-1 overflow-hidden rounded-full bg-brand/10 transition-opacity duration-300",
        active ? "opacity-100" : "opacity-0",
      )}
      role="progressbar"
      aria-hidden={!active}
      aria-label={label}
    >
      {active && (
        <div className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-brand motion-safe:animate-barra-carga" />
      )}
    </div>
  );
}
