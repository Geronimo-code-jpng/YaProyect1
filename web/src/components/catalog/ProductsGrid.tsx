"use client";

import React, { useState, useEffect } from "react"
import type { Product, CartItem } from "../../types";
import Link from "next/link";
import Image from "next/image";
import { useCart } from "../../contexts/CartContext";
import CantidadEditable from "../CantidadEditable";
import {
  escalasDe,
  hay,
  hayBulto,
  hayUnidad,
  nombreDe,
  precioDe,
  precioBulto,
  tieneUnidad,
  tipoValido,
  unidadesPorBulto,
  type Tipo,
} from "../../lib/presentaciones";

// Imagen por defecto (estática, servida desde /public) cuando el producto no
// tiene una imagen cargada.
export const getDefaultProductImage = (_productId?: number) => {
  return "/producto-placeholder.svg";
};

// Cuántas tarjetas se muestran de entrada y cuántas suma cada "Ver más".
// Limita el DOM y, sobre todo, cuántas imágenes puede llegar a pedir el
// navegador al optimizador / a Blob de una sola vez.
const PAGE_SIZE = 24;

export default function ProductsGrid({ products }: { products: any; onAddToCart?: (product: any) => void }) {
  const { cart, addToCart, updateQuantity, removeFromCart } = useCart();
  const [addedToCart, setAddedToCart] = useState(new Set());
  const [selectedTypes, setSelectedTypes] = useState({});
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Firma estable del listado filtrado: cambia sólo cuando cambia el resultado
  // (categoría / búsqueda), no en cada render. Al cambiar, volvemos a la
  // primera página.
  const listSignature = `${products.length}:${products[0]?.Id ?? ""}:${
    products[products.length - 1]?.Id ?? ""
  }`;
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [listSignature]);

  const visibleProducts = products.slice(0, visibleCount);
  const hasMore = visibleCount < products.length;

  // Qué presentación está elegida en cada tarjeta. Si nadie eligió nada: el
  // bulto, salvo que solo queden unidades sueltas. "Unidad" solo existe si el
  // sistema dice que el artículo tiene suelto.
  const tipoElegido = (producto: Product): Tipo => tipoValido(producto, selectedTypes[producto.Id]);

  // Sin nada que vender de la presentación elegida (o sin stock del todo)
  const sinStock = (producto: Product) =>
    (!producto.Stock && producto.Stock !== undefined) || !hay(producto, tipoElegido(producto));

  // Lo que ya hay en el carrito de esta presentación (la cantidad sale de ahí,
  // así coincide con el inicio y con el carrito)
  const enCarrito = (producto: Product, tipo: Tipo) =>
    cart.find((i) => String(i.Id) === String(producto.Id) && (i.tipo || "Bulto") === tipo);

  const cambiarCantidad = (producto: Product, tipo: Tipo, event, delta: number) => {
    event.preventDefault();
    event.stopPropagation();
    const item = enCarrito(producto, tipo);
    if (!item) return;
    if (item.cantidad + delta < 1) removeFromCart(producto.Id, tipo);
    else updateQuantity(producto.Id, item.cantidad + delta, tipo);
  };

  const getDiscount = (producto) => {
    const d = parseInt(producto.Oferta) || 0;
    return d > 0 && d < Number(producto.precio) ? d : 0;
  };

  const handleAddToCart = (producto, event, tipo: Tipo = "Bulto") => {
    event.preventDefault();
    event.stopPropagation();
    // No se agrega una presentación de la que no hay
    if (!hay(producto, tipo)) return;

    const nombre = nombreDe(producto, tipo);
    const nombreSeguro = nombre
      ? nombre.replace(/[^a-zA-Z0-9\sáéíóúÁÉÍÓÚñÑüÜ.-]/g, "").trim()
      : "Producto";
    const imgSrc =
      producto.Imagen || producto.imagen || getDefaultProductImage(producto.Id);

    const discount = getDiscount(producto);
    const quantityPerBundle = unidadesPorBulto(producto);
    // El precio de cada presentación lo manda el sistema: ya no se calcula acá
    const finalPrice = precioDe(producto, tipo);

    addToCart({
      Id: producto.Id,
      nombre: nombreSeguro,
      precio: finalPrice,
      imagen: imgSrc,
      cantidad: 1,
      tipo: tipo,
      precio_unitario: finalPrice,
      precio_base: finalPrice,
      escalas: escalasDe(producto, tipo),
      quantity_per_bundle: quantityPerBundle,
      Oferta: producto.Oferta,
      descuento: discount,
    } as CartItem);
// 2. --- INICIO DATALAYER PARA GA4 ---
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: "add_to_cart",
      ecommerce: {
        currency: "ARS", // Cambia a "USD", "MXN", etc. si corresponde
        value: finalPrice, // Como la cantidad aquí está forzada a 1, el valor total es finalPrice
        items: [
          {
            item_id: String(producto.Id),
            item_name: nombreSeguro,
            price: finalPrice,
            quantity: 1, // En este código específico, siempre agregas de a 1
            item_category: tipo
          }
        ]
      }
    });
    // --- FIN DATALAYER PARA GA4 ---
    // Visual feedback using React state
    setAddedToCart((prev) => new Set(prev).add(producto.Id));

    setTimeout(() => {
      setAddedToCart((prev) => {
        const newSet = new Set(prev);
        newSet.delete(producto.Id);
        return newSet;
      });
    }, 1000);
  };

  if (products.length === 0) {
    return (
      <div className="col-span-full text-center py-10 text-gray-400 font-bold">
        No se encontraron productos.
      </div>
    );
  }

  return (
    <>
    <div
      id="productsGrid"
      className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-2 md:gap-6"
    >
      {visibleProducts.map((producto: Product) => {
        // Con "Unidad" elegida se ve el nombre del suelto, no el del bulto
        const nombre = nombreDe(producto, tipoElegido(producto));
        const nombreSeguro = nombre
          ? nombre
              .replace(/"/g, "&quot;")
              .replace(/'/g, "&#39;")
              .trim()
          : "Producto";
        const precioNumero = Number(producto.precio) || 0;

        return (
          <Link
            key={producto.Id}
            href={`/producto/${producto.Id}`}
            className="product-card bg-white rounded-sm border border-gray-200 overflow-hidden flex flex-col relative hover:shadow-lg transition-shadow group"
          >
            {producto.Oferta && (
              <div className="absolute top-3 right-3 bg-red-600 text-white text-[11px] font-black px-2.5 py-1 rounded shadow-md uppercase z-10 animate-pulse">
                <i className="fas fa-fire"></i> OFERTA
              </div>
            )}

            {/* Product Image */}
            <div className="relative pt-[100%] bg-white p-4">
              {(() => {
                // Usar solo imágenes de Supabase Storage o placeholder
                const imgSrc =
                  producto.Imagen ||
                  producto.imagen ||
                  getDefaultProductImage(producto.Id);
                return (
                  <Image
                    src={imgSrc}
                    fill
                    sizes="(max-width: 768px) 50vw, (max-width: 1024px) 25vw, 20vw"
                    className="object-contain p-5 mix-blend-multiply"
                    alt={nombreSeguro}
                    onError={(e) => {
                      // Si falla la imagen, usar placeholder
                      if (
                        (e.target as HTMLImageElement).src !== getDefaultProductImage(producto.Id)
                      ) {
                        (e.target as HTMLImageElement).src = getDefaultProductImage(producto.Id);
                      }
                    }}
                  />
                );
              })()}

              {/* Barra de SIN STOCK */}
              {!producto.Stock && producto.Stock !== undefined && (
                <div className="absolute inset-0 bg-gray-900/80 flex items-center justify-center z-20">
                  <div className="bg-gray-600 text-white px-6 py-3 rounded-lg font-black text-lg shadow-lg transform rotate-12">
                    <i className="fas fa-times-circle mr-2"></i>
                    SIN STOCK
                  </div>
                </div>
              )}
            </div>

            {/* Product Info */}
            <div className="p-5 flex flex-col flex-1 border-t border-gray-100 bg-gray-50/50">
              <h3 className="text-sm text-gray-800 font-bold leading-snug mb-3 line-clamp-2 h-10">
                {nombreSeguro}
              </h3>
              <div className="mt-auto">
                {/* Unit/Bundle Selector: cada presentación se deshabilita si no hay de ella */}
                <div className="flex gap-2 mb-3">
                  {tieneUnidad(producto) && (
                    <button
                      disabled={!hayUnidad(producto)}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedTypes((prev) => ({
                          ...prev,
                          [producto.Id]: "Unidad",
                        }));
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-black transition ${
                        !hayUnidad(producto)
                          ? "bg-gray-100 text-gray-400 line-through cursor-not-allowed"
                          : tipoElegido(producto) === "Unidad"
                            ? "bg-[#FF6600] text-white"
                            : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                      }`}
                    >
                      <i className="fas fa-box text-xs mr-1"></i>
                      Unidad
                    </button>
                  )}
                  <button
                    disabled={!hayBulto(producto)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedTypes((prev) => ({
                        ...prev,
                        [producto.Id]: "Bulto",
                      }));
                    }}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-black transition ${
                      !hayBulto(producto)
                        ? "bg-gray-100 text-gray-400 line-through cursor-not-allowed"
                        : tipoElegido(producto) === "Bulto"
                          ? "bg-[#FF6600] text-white"
                          : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    <i className="fas fa-boxes text-xs mr-1"></i>
                    Bulto
                  </button>
                </div>

                {/* Dynamic Price */}
                {(() => {
                  const bundleOriginal = precioBulto(producto);
                  const discount = getDiscount(producto);
                  const isBulto = tipoElegido(producto) === "Bulto";
                  const applyDiscount = discount > 0;
                  const bundleSale = bundleOriginal + discount;
                  const displayPrice = precioDe(producto, tipoElegido(producto));
                  const displayOriginal = isBulto ? bundleOriginal : null;
                  // Descuento por cantidad: en la tarjeta va la primera escala;
                  // la lista entera está en el detalle del producto
                  const [primeraEscala] = escalasDe(producto, tipoElegido(producto));

                  return (
                    <div className="mb-1">
                      {primeraEscala && (
                        <p className="mb-1 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-black text-emerald-800">
                          <i className="fas fa-tags mr-1"></i>
                          Llevando {primeraEscala.desde}: ${primeraEscala.precio.toLocaleString("es-AR")} c/u
                        </p>
                      )}
                      <div className="flex items-baseline gap-2">
                        <p
                          className={`[@media(max-width:390px)]:text-sm text-2xl font-black tracking-tight ${applyDiscount && isBulto ? "text-red-600" : "text-zinc-900"}`}
                        >
                          ${displayPrice.toLocaleString("es-AR")}
                        </p>
                        {displayOriginal && applyDiscount && (
                          <span className="text-sm text-gray-400 line-through">
                            ${bundleSale.toLocaleString("es-AR")}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {(() => {
                  const tipo = tipoElegido(producto);
                  const item = !sinStock(producto) && !addedToCart.has(producto.Id) && enCarrito(producto, tipo);
                  if (!item) return (
                  <button
                    onClick={(e) => handleAddToCart(producto, e, tipoElegido(producto))}
                    disabled={sinStock(producto)}
                    className={`mt-2 w-full border-2 py-2.5 rounded-xl font-black text-sm transition flex items-center justify-center gap-2 shadow-sm group-hover:border-orange-700 ${
                      sinStock(producto)
                        ? "bg-gray-300 text-gray-500 border-gray-400 cursor-not-allowed"
                        : addedToCart.has(producto.Id)
                          ? "bg-[#FF6600] text-white border-[#FF6600]"
                          : "bg-white text-[#FF6600] border-[#FF6600] hover:bg-[#FF6600] hover:text-white"
                    }`}
                  >
                    <i
                      className={`fas ${
                        sinStock(producto)
                          ? "fa-ban"
                          : addedToCart.has(producto.Id)
                            ? "fa-check"
                            : "fa-cart-plus"
                      }`}
                    ></i>
                    {sinStock(producto)
                      ? "NO DISPONIBLE"
                      : addedToCart.has(producto.Id)
                        ? "AGREGADO"
                        : "AGREGAR"}
                  </button>
                  );
                  // Ya está en el carrito: − cantidad +, como en el inicio
                  const boton = "h-full aspect-square rounded-lg flex items-center justify-center text-[#FF6600] hover:bg-white active:scale-90 transition";
                  return (
                    <div
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      className="mt-2 w-full h-11 border-2 border-[#FF6600] bg-orange-50 rounded-xl flex items-center justify-between p-0.5"
                    >
                      <button aria-label="Uno menos" onClick={(e) => cambiarCantidad(producto, tipo, e, -1)} className={boton}>
                        <i className={`fas ${item.cantidad > 1 ? "fa-minus" : "fa-trash-alt"} text-sm`}></i>
                      </button>
                      <CantidadEditable
                        cantidad={item.cantidad}
                        alCambiar={(n) => (n > 0 ? updateQuantity(producto.Id, n, tipo) : removeFromCart(producto.Id, tipo))}
                        className="flex-1 self-stretch flex flex-col items-center justify-center font-black text-gray-900 tabular-nums text-center leading-none"
                      >
                        {item.cantidad}
                        <span className="block text-[10px] font-bold text-gray-500">
                          {tipo === "Bulto" ? (item.cantidad === 1 ? "bulto" : "bultos") : (item.cantidad === 1 ? "unidad" : "unidades")}
                        </span>
                      </CantidadEditable>
                      <button aria-label="Uno más" onClick={(e) => cambiarCantidad(producto, tipo, e, 1)} className={boton}>
                        <i className="fas fa-plus text-sm"></i>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          </Link>
        );
      })}{" "}
    </div>

    {hasMore && (
      <div className="flex flex-col items-center gap-2 mt-8">
        <p className="text-sm font-bold text-gray-400">
          Mostrando {visibleProducts.length} de {products.length}
        </p>
        <button
          type="button"
          onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
          className="px-6 py-3 rounded-xl bg-[#FF6600] text-white font-black hover:bg-orange-700 transition shadow-lg"
        >
          Ver más productos
        </button>
      </div>
    )}
    </>
  );
}
