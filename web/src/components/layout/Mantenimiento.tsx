"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

// Cartel TEMPORAL de "web en arreglo". Tapa toda la tienda hasta HASTA y
// después desaparece solo (no hace falta sacarlo para que la web vuelva).
// El panel /admin queda libre. Para quitarlo del todo: borrar este archivo y
// su línea en app/layout.tsx.
const HASTA = new Date("2026-11-30T21:00:00-03:00").getTime();
const WHATSAPP =
  "https://wa.me/5493425084197?text=" +
  encodeURIComponent("Hola! Quiero hacer un pedido");

function dosDigitos(n: number) {
  return String(n).padStart(2, "0");
}

export default function Mantenimiento() {
  const pathname = usePathname();
  // Arranca visible (igual en servidor y cliente) y el efecto lo oculta si ya
  // pasó la hora, para no mostrar la tienda medio segundo antes del cartel.
  const [restante, setRestante] = useState<number | null>(null);
  const [terminado, setTerminado] = useState(false);

  useEffect(() => {
    const tick = () => {
      const r = HASTA - Date.now();
      if (r <= 0) {
        setTerminado(true);
        return false;
      }
      setRestante(r);
      return true;
    };
    if (!tick()) return;
    const id = setInterval(() => {
      if (!tick()) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const visible = !terminado && !pathname.startsWith("/admin");

  useEffect(() => {
    if (!visible) return;
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previo;
    };
  }, [visible]);

  if (!visible) return null;

  const seg = restante === null ? null : Math.floor(restante / 1000);
  const partes =
    seg === null
      ? ["--", "--", "--"]
      : [
          dosDigitos(Math.floor(seg / 3600)),
          dosDigitos(Math.floor((seg % 3600) / 60)),
          dosDigitos(seg % 60),
        ];

  return (
    <div className="mant-fondo" role="dialog" aria-modal="true" aria-labelledby="mant-titulo">
      <style>{CSS}</style>
      <div className="mant-circulo mant-circulo-a" aria-hidden="true" />
      <div className="mant-circulo mant-circulo-b" aria-hidden="true" />
      <div className="mant-logo">
        <span className="mant-logo-ya">YA!</span>
        <span className="mant-logo-may">MAYORISTA</span>
      </div>
      <div className="mant-caja">
        <svg className="mant-dibujo" viewBox="0 0 200 160" aria-hidden="true">
          {/* chispas */}
          <g className="mant-chispas">
            <circle cx="92" cy="80" r="3" />
            <circle cx="86" cy="72" r="2.5" />
            <circle cx="94" cy="66" r="2" />
            <circle cx="132" cy="80" r="3" />
            <circle cx="138" cy="76" r="2" />
          </g>
          {/* yunque */}
          <g fill="#111827">
            <path d="M40 84 H150 C150 84 168 84 176 92 H150 V100 H40 C34 100 30 94 30 90 C30 87 34 84 40 84 Z" />
            <rect x="72" y="100" width="46" height="16" />
            <path d="M62 116 H128 L138 134 H52 Z" />
            <rect x="46" y="134" width="98" height="8" rx="2" />
          </g>
          <rect x="40" y="84" width="110" height="4" fill="#374151" />
          {/* martillo (gira desde la punta del mango) */}
          <g className="mant-martillo">
            <rect x="122" y="68" width="60" height="7" rx="3" fill="#374151" />
            <rect x="99" y="58" width="26" height="26" rx="4" fill="#FF6600" />
            <rect x="99" y="58" width="6" height="26" rx="2" fill="#ff7a1a" />
          </g>
        </svg>

        <h1 id="mant-titulo" className="mant-titulo">
          Estamos mejorando la página
        </h1>
        <p className="mant-texto">Volvemos hoy a las <b>21:00 hs</b>. ¡Gracias por la paciencia!</p>

        <div className="mant-contador" aria-live="polite">
          {["Horas", "Min", "Seg"].map((etiqueta, i) => (
            <div key={etiqueta} className="mant-celda">
              <span className="mant-numero">{partes[i]}</span>
              <span className="mant-etiqueta">{etiqueta}</span>
            </div>
          ))}
        </div>

        <a className="mant-boton" href={WHATSAPP} target="_blank" rel="noopener noreferrer">
          <i className="fab fa-whatsapp" aria-hidden="true"></i>
          Hacé tu pedido por acá
        </a>
      </div>
    </div>
  );
}

const CSS = `
.mant-fondo{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px 16px;background:linear-gradient(135deg,#ff7a1a 0%,#f74d00 55%,#d93a00 100%);font-family:Inter,system-ui,sans-serif;overflow:hidden auto}
.mant-circulo{position:absolute;border-radius:9999px;pointer-events:none}
.mant-circulo-a{top:-120px;right:-80px;width:360px;height:360px;background:rgba(255,255,255,.10)}
.mant-circulo-b{bottom:-160px;left:-100px;width:420px;height:420px;background:rgba(0,0,0,.05)}
.mant-logo{position:relative;display:flex;align-items:center;gap:8px;color:#fff;line-height:1}
.mant-logo-ya{font-size:2.6rem;font-weight:900;font-style:italic}
.mant-logo-may{font-size:1.4rem;font-weight:900;letter-spacing:-.025em}
.mant-caja{position:relative;width:100%;max-width:440px;text-align:center;background:#fff;border-radius:24px;padding:28px 22px;box-shadow:0 25px 50px -12px rgba(124,45,18,.45)}
.mant-dibujo{width:190px;max-width:70%;height:auto;margin:0 auto 8px;display:block;overflow:visible}
.mant-martillo{transform-box:view-box;transform-origin:180px 71px;animation:mant-golpe 1s ease-in infinite}
.mant-chispas{fill:#ffb020;opacity:0;transform-box:view-box;transform-origin:112px 84px;animation:mant-chispa 1s ease-out infinite}
@keyframes mant-golpe{0%,40%{transform:rotate(40deg)}55%{transform:rotate(0deg)}62%{transform:rotate(6deg)}100%{transform:rotate(40deg)}}
@keyframes mant-chispa{0%,53%{opacity:0;transform:scale(.4) translateY(4px)}58%{opacity:1;transform:scale(1.2) translateY(-4px)}75%{opacity:0;transform:scale(1.6) translateY(-10px)}100%{opacity:0}}
.mant-titulo{font-size:1.6rem;line-height:1.15;font-weight:900;letter-spacing:-.025em;color:#111827;margin:0 0 6px}
.mant-texto{color:#4b5563;margin:0 0 20px;font-size:1rem}
.mant-texto b{color:#FF6600}
.mant-contador{display:flex;justify-content:center;gap:10px;margin-bottom:24px}
.mant-celda{min-width:74px;background:linear-gradient(135deg,#ff7a1a,#f74d00);color:#fff;border-radius:16px;padding:10px 6px;display:flex;flex-direction:column;box-shadow:0 6px 14px rgba(249,115,22,.25)}
.mant-numero{font-size:1.9rem;font-weight:900;font-variant-numeric:tabular-nums;line-height:1.1}
.mant-etiqueta{font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,255,255,.85)}
.mant-boton{display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%;background:#25D366;color:#fff;font-weight:800;font-size:1.1rem;padding:14px 18px;border-radius:999px;text-decoration:none;box-shadow:0 8px 20px rgba(37,211,102,.35);transition:background .2s}
.mant-boton:hover{background:#1ebe57}
.mant-boton i{font-size:1.4rem}
@media (prefers-reduced-motion:reduce){.mant-martillo,.mant-chispas{animation:none}}
`;
