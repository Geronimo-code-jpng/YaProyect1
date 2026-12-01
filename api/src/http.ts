// Respuestas JSON y el adaptador entre la Function URL de Lambda y los
// handlers, que trabajan con Request/Response estándar (igual que las Route
// Handlers de Next que había antes).

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

// Deja que CloudFront guarde la respuesta (catálogo, categorías): con el
// stock cambiando a cada venta el caché es corto a propósito.
export function jsonCached(data: unknown, sMaxAge = 60, swr = 120) {
  return json(data, 200, {
    "Cache-Control": `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
  });
}

export function redirigir(url: string, cookies: string[] = []) {
  const headers = new Headers({ Location: url });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

export function leerCookie(request: Request, nombre: string): string | undefined {
  const linea = request.headers.get("cookie") ?? "";
  for (const parte of linea.split(/;\s*/)) {
    const i = parte.indexOf("=");
    if (i > 0 && parte.slice(0, i) === nombre) return decodeURIComponent(parte.slice(i + 1));
  }
  return undefined;
}

// --- Lambda Function URL (payload 2.0) <-> Request/Response ---------------

export interface EventoUrl {
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string>;
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string } };
}

export function aRequest(e: EventoUrl): Request {
  const metodo = e.requestContext.http.method;
  const headers = new Headers(e.headers ?? {});
  if (e.cookies?.length) headers.set("cookie", e.cookies.join("; "));
  const url = `https://${headers.get("host") ?? "localhost"}${e.rawPath}${e.rawQueryString ? `?${e.rawQueryString}` : ""}`;
  const body = e.body === undefined || metodo === "GET" || metodo === "HEAD"
    ? undefined
    : e.isBase64Encoded ? Buffer.from(e.body, "base64") : e.body;
  return new Request(url, { method: metodo, headers, body });
}

export async function deResponse(r: Response) {
  const headers: Record<string, string> = {};
  const cookies: string[] = r.headers.getSetCookie();
  r.headers.forEach((v, k) => { if (k !== "set-cookie") headers[k] = v; });
  const texto = await r.text();
  return { statusCode: r.status, headers, cookies, body: texto };
}
