"use client";

import { useRef, useState, type ReactNode } from "react";

// Dos toques dentro de este tiempo cuentan como doble toque
const DOBLE_TOQUE_MS = 350;

/**
 * El número del − cantidad +. Con doble toque (o doble clic) se vuelve un
 * cuadro para escribir la cantidad: Enter o tocar afuera la guarda, Escape la
 * deja como estaba. Con 0 se saca del carrito (eso lo decide `alCambiar`).
 *
 * El doble toque se cuenta a mano: el iPhone no siempre avisa "dblclick".
 */
export default function CantidadEditable({
  cantidad,
  alCambiar,
  className = "",
  children,
}: {
  cantidad: number;
  alCambiar: (nueva: number) => void;
  className?: string;
  children?: ReactNode;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState("");
  const ultimoToque = useRef(0);
  const cancelado = useRef(false);

  const parar = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const tocar = (e: React.MouseEvent) => {
    parar(e);
    const ahora = Date.now();
    if (ahora - ultimoToque.current < DOBLE_TOQUE_MS) {
      ultimoToque.current = 0;
      cancelado.current = false;
      setTexto(String(cantidad));
      setEditando(true);
    } else {
      ultimoToque.current = ahora;
    }
  };

  const guardar = () => {
    setEditando(false);
    if (cancelado.current) return;
    const nueva = parseInt(texto, 10);
    if (Number.isFinite(nueva) && nueva >= 0 && nueva !== cantidad) alCambiar(Math.min(nueva, 9999));
  };

  if (editando) {
    return (
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        enterKeyHint="done"
        autoFocus
        aria-label="Cantidad"
        value={texto}
        onChange={(e) => setTexto(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
        onFocus={(e) => e.target.select()}
        onClick={parar}
        onBlur={guardar}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            // Que no mande el formulario de alrededor (ej. el buscador)
            parar(e);
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            parar(e);
            cancelado.current = true;
            e.currentTarget.blur();
          }
        }}
        className="w-14 h-[80%] min-w-0 rounded-md bg-white text-center font-black text-gray-900 tabular-nums outline-none ring-2 ring-[#f74d00]"
      />
    );
  }

  return (
    <span
      onClick={tocar}
      title="Tocá dos veces para escribir la cantidad"
      className={`touch-manipulation select-none cursor-text ${className}`}
    >
      {children ?? cantidad}
    </span>
  );
}
