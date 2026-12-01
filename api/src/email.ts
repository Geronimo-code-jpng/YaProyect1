import { T, consultar } from "./db";

// El teclado del celular (sobre todo el de Samsung en Android) pone la primera
// letra del email en mayúscula y a veces le agrega un espacio al final. Para
// la base "Juan@gmail.com" y "juan@gmail.com" eran cuentas distintas, así que
// la persona no podía entrar. Todo email se guarda y se busca así.
export function normalizarEmail(email: unknown): string {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

// Los perfiles con ese email, sin importar mayúsculas ni espacios: cada perfil
// guarda `email_norm` (índice por_email), también las cuentas viejas.
export async function perfilesPorEmail(email: unknown) {
  const norm = normalizarEmail(email);
  if (!norm) return [];
  const filas = await consultar({
    TableName: T.perfiles,
    IndexName: "por_email",
    KeyConditionExpression: "email_norm = :e",
    ExpressionAttributeValues: { ":e": norm },
  });
  return filas.sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
}
