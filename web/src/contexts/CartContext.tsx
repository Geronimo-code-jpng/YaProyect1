"use client";

import { useState, createContext, useContext, useEffect, type ReactNode } from "react";
import type { Product } from '../types';
import { escalasDe, precioPorCantidad } from "../lib/presentaciones";

// 24 h sin tocarlo. Con 1 h, quien armaba el pedido y volvía más tarde lo
// encontraba vacío. Precio y stock se vuelven a chequear al enviar el pedido.
const CART_EXPIRATION = 1000 * 60 * 60 * 24;
const STORAGE_KEY = "yaCart";

interface CartItem extends Product {
  cantidad: number;
  tipo: string;
  precio_unitario: number;
  quantity_per_bundle: number;
  oferta?: string;
  descuento?: number;
  /** De dónde entró al carrito (ej. "sugerencia-recompra"): ver lib/sugeridos. */
  origen?: string;
}

interface CartContextValue {
  cart: CartItem[];
  addToCart: (product: Product & { cantidad?: number; tipo?: string; origen?: string }) => void;
  removeFromCart: (id: number | string, tipo?: string | null) => void;
  updateQuantity: (id: number | string, cantidad: number, tipo?: string | null) => void;
  clearCart: () => void;
  replaceCart: (items: CartItem[]) => void;
  cartTotal: number;
  cartCount: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  /** Sube cada vez que entra algo al carrito (de cualquier botón): el changuito se sacude. */
  entradas: number;
}

const CartContext = createContext<CartContextValue | null>(null);

// Cambia la cantidad de un renglón y, si tiene descuento por cantidad, el
// precio de cada una. Un renglón sin escalas (o guardado antes de que
// existieran) conserva su precio.
function conPrecioPorCantidad(item: CartItem, cantidad: number): CartItem {
  if (!item.escalas?.length) return { ...item, cantidad };
  const precio = precioPorCantidad(Number(item.precio_base ?? item.precio) || 0, item.escalas, cantidad);
  return { ...item, cantidad, precio, precio_unitario: precio };
}

export const CartProvider = ({ children }: { children: ReactNode }) => {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [entradas, setEntradas] = useState(0);

  // Entró algo: se sacude el changuito y, en los celulares que lo permiten
  // (Android; el iPhone no deja), vibra
  const avisarEntrada = () => {
    setEntradas((n) => n + 1);
    try {
      navigator.vibrate?.(30);
    } catch {}
  };

  // Cargar el carrito guardado recién en el cliente (localStorage no existe en SSR)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.expira && Date.now() > parsed.expira) {
          localStorage.removeItem(STORAGE_KEY);
        } else {
          setCart(parsed.data || []);
        }
      }
    } catch {
      // ignorar carrito corrupto
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const payload = { data: cart, expira: Date.now() + CART_EXPIRATION };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (error: unknown) {
      console.error("Error guardando carrito:", error);
      if (error instanceof Error && error.name === "QuotaExceededError") {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, [cart, hydrated]);

  const addToCart = (product: Product & { cantidad?: number; tipo?: string; origen?: string }) => {
    if (!product.Id) {
      console.error("Error: El producto no tiene un ID válido", product);
      return;
    }
    avisarEntrada();
    setCart((prev) => {
      const productId = String(product.Id);
      const productType = product.tipo || "Bulto";
      // Descuento por cantidad: el renglón guarda el precio de siempre y las
      // escalas, y el precio de cada una sale de la cantidad que se lleva
      const escalas = product.escalas ?? escalasDe(product, productType === "Unidad" ? "Unidad" : "Bulto");
      const base = Number(product.precio_base ?? product.precio_unitario ?? product.precio) || 0;
      const exists = prev.find(
        (item) => String(item.Id) === productId && (item.tipo || "Bulto") === productType
      );
      if (exists) {
        return prev.map((item) => {
          if (String(item.Id) !== productId || (item.tipo || "Bulto") !== productType) return item;
          return conPrecioPorCantidad(
            { ...item, precio_base: item.precio_base ?? base, escalas: item.escalas ?? escalas },
            item.cantidad + (product.cantidad || 1),
          );
        });
      }
      const cantidad = product.cantidad || 1;
      const precio = precioPorCantidad(base, escalas, cantidad);
      return [
        ...prev,
        {
          ...product,
          Id: Number(productId),
          cantidad,
          tipo: productType,
          precio,
          precio_unitario: precio,
          precio_base: base,
          escalas,
          quantity_per_bundle: product.quantity_per_bundle || 1,
          oferta: product.Oferta,
          descuento: product.descuento,
        } as CartItem,
      ];
    });
  };

  const removeFromCart = (id: number | string, tipo: string | null = null) => {
    setCart((prev) => {
      if (tipo) {
        return prev.filter(
          (item) => String(item.Id) !== String(id) || (item.tipo || "Bulto") !== tipo
        );
      }
      return prev.filter((item) => String(item.Id) !== String(id));
    });
  };

  const updateQuantity = (id: number | string, cantidad: number, tipo: string | null = null) => {
    if (cantidad < 1) return;
    const antes = cart.find(
      (item) => String(item.Id) === String(id) && (!tipo || (item.tipo || "Bulto") === tipo)
    );
    if (antes && cantidad > antes.cantidad) avisarEntrada();
    setCart((prev) =>
      prev.map((item) => {
        const matchesId = String(item.Id) === String(id);
        const matchesType = !tipo || (item.tipo || "Bulto") === tipo;
        return matchesId && matchesType ? conPrecioPorCantidad(item, cantidad) : item;
      })
    );
  };

  const clearCart = () => setCart([]);

  const replaceCart = (items: CartItem[]) => setCart(items);

  const cartTotal = cart.reduce((acc: number, item) => acc + item.precio * item.cantidad, 0);
  const cartCount = cart.reduce((acc: number, item) => acc + item.cantidad, 0);

  return (
    <CartContext.Provider
      value={{
        cart, addToCart, removeFromCart, updateQuantity, clearCart, replaceCart,
        cartTotal, cartCount, isCartOpen, setIsCartOpen, entradas,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within CartProvider');
  return context;
};
