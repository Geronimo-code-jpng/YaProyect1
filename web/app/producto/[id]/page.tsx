import ProductDetailPage from "@/src/screens/ProductDetailPage";

// Sitio estático: se genera una sola página (/producto/_) y CloudFront manda
// ahí cualquier /producto/<id>. El id lo lee la página de la dirección.
export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <ProductDetailPage />;
}
